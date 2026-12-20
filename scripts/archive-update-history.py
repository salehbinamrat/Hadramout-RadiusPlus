#!/usr/bin/env python3
"""Opt-in, offline rotation of older *paired* recovery points. Report only by default."""
import argparse
import fcntl
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import time
from contextlib import ExitStack
from pathlib import Path

STATE = Path('/var/lib/hadramout-update')
PRIVATE = STATE / 'private'
ROOT = Path('/var/www')
ARCHIVE = Path('/mnt/hadramout-recovery')
PAIR = re.compile(r'backup-([a-f0-9]{40})-([0-9]{10})')


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def verify_backup(backup, sha):
    for filename, manifest in [('database.sql', 'database.sha256'), ('files.tar', 'files.sha256'),
                               ('recovery-point', 'metadata.sha256'), ('migrations-v24.json', 'metadata.sha256')]:
        for item in [backup / filename, backup / manifest]:
            require(stat.S_ISREG(item.lstat().st_mode), 'Expected a regular file')
        with (backup / filename).open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        require(digest + '  ' + filename in (backup / manifest).read_text().splitlines(), 'Recovery checksum mismatch')
    require('installed=' + sha in (backup / 'recovery-point').read_text().splitlines(), 'Wrong recovery point')
    require(int((backup / 'database-restored-tables').read_text()) > 0, 'Missing restore evidence')


def candidates(private, root, now):
    points = []
    for backup in private.iterdir():
        m = PAIR.fullmatch(backup.name)
        if not m:
            continue
        sha, stamp = m.groups()
        old = root / ('.hadramout-previous-' + sha + '-' + stamp)
        if not old.exists():  # orphaned staging, failure or a manual recovery
            continue
        require(all(stat.S_ISDIR(p.lstat().st_mode) for p in [backup, old]), 'Unexpected symlink')
        points.append((int(stamp), sha, backup, old))
    # Never use an incomplete/corrupt pair to justify removing a healthy one.
    for i, (stamp, sha, backup, old) in enumerate(sorted(points, reverse=True)):
        verify_backup(backup, sha)
        if i >= 2 and now - stamp >= 30 * 86400:
            yield backup, old


def idle():
    for name in ('swap.journal', 'expansion.pending', 'v24.journal'):
        require(not os.path.lexists(PRIVATE / name), 'Unresolved recovery journal')
    require(json.loads((STATE / 'status.json').read_text())['phase'] == 'done', 'Last update not complete')


def archive_pair(backup, old):
    # Abort before pruning if any nested mount exists, including bind mounts.
    mounts = [line.split()[4] for line in Path('/proc/self/mountinfo').read_text().splitlines()]
    require(not any(m == str(p) or m.startswith(str(p)+'/') for p in (backup, old) for m in mounts),
            'Mounted content must be reviewed manually')
    target = ARCHIVE / (backup.name + '.tar')
    partial = target.with_suffix('.partial')
    require(not os.path.lexists(target) and not os.path.lexists(partial), 'Archive already present, verify manually')
    tar = ['/usr/bin/tar', '--one-file-system', '--acls', '--xattrs', '--numeric-owner', '-C', '/']
    env = {'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'}
    with partial.open('xb') as f:
        subprocess.run(tar + ['-cf', '-', '--', str(backup)[1:], str(old)[1:]], stdout=f, env=env, check=True)
        f.flush()
        os.fsync(f.fileno())
    subprocess.run(tar + ['-df', str(partial)], env=env, check=True)
    partial.rename(target)
    subprocess.run(['/usr/bin/sync', '-f', str(ARCHIVE)], env=env, check=True)
    idle()
    require(os.path.ismount(ARCHIVE) and target.is_file(), 'Archive unavailable')
    # Symlink-resistant deletion, only after byte comparison and durable rename.
    shutil.rmtree(old)
    shutil.rmtree(backup)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='move eligible pairs to the separate recovery disk')
    args = parser.parse_args()
    os.umask(0o077)
    require(os.geteuid() == 0 and shutil.rmtree.avoids_symlink_attacks, 'Requires root on Linux')
    for path in (PRIVATE, ROOT, STATE):
        require(path.resolve() == path and path.stat().st_uid == 0 and not path.stat().st_mode & 0o022, 'Untrusted directory')
    if args.apply:
        require(ARCHIVE.resolve() == ARCHIVE and os.path.ismount(ARCHIVE)
                and ARCHIVE.stat().st_uid == 0 and not ARCHIVE.stat().st_mode & 0o077
                and ARCHIVE.stat().st_dev not in (ROOT.stat().st_dev, PRIVATE.stat().st_dev),
                'Mount a separate, root-only recovery disk first')
    with ExitStack() as stack:
        for name in ('request.lock', 'worker.lock'):
            lock = stack.enter_context((PRIVATE / name).open('a'))
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        idle()
        for backup, old in list(candidates(PRIVATE, ROOT, time.time())):
            print('ARCHIVE' if args.apply else 'ELIGIBLE', backup.name)
            if args.apply:
                archive_pair(backup, old)


if __name__ == '__main__':
    main()
