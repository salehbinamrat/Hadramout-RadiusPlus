#!/usr/bin/env bash
# Phase 5A, synthetic file recovery only. The sole argument is an evidence
# destination. No option accepts a live installation path or an input archive.
set -euo pipefail
umask 077
if [ "$#" -ne 1 ]; then
  echo 'Usage: bash scripts/phase5a/files.sh /path/to/files.json' >&2
  exit 2
fi
python3 -I - "$1" <<'PY'
import base64
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tarfile
import tempfile
from time import monotonic_ns

# Mirror the layout in frontend/vps-install/safe-update/worker.sh and the
# upload paths in backend/src/lib/upload-dir.ts and the customer proof routes.
# All paths are relative to a fresh, private temporary directory.
APP = 'var/www/salfanet-radius'
UPLOAD = 'var/data/salfanet/uploads'
LAB = 'phase5a-files-v1'
ROOT = os.geteuid() == 0
SYSTEM = (os.geteuid(), os.getegid())
SERVICE = (49101, 49101) if ROOT else SYSTEM
RADIUS = (0, 49102) if ROOT else SYSTEM
# Two known, internal links used by debian-vm-service-guest.sh. No generic
# link following, including when checking the restored tree.
LINKS = {f'{APP}/{part}/.env': '../.env' for part in ('backend', 'frontend')}
# Tiny, synthetic PNG; no real payment proof, identity or credentials.
PNG = base64.b64decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUB'
    'AScY42YAAAAASUVORK5CYII=')
# Application template sources are versioned files. Templates saved in
# voucher_templates, isolation_templates, etc. belong to the database drill.
FILES = {
    f'{APP}/.env': ('configuration', 0o600, SERVICE, b'PHASE5A_SYNTHETIC=1\n'),
    f'{APP}/ecosystem.config.js': ('configuration', 0o640, SERVICE, b'module.exports = { apps: [] };\n'),
    'etc/nginx/sites-available/salfanet': ('configuration', 0o644, SYSTEM, b'# lab only\n'),
    'etc/freeradius/3.0/sites-enabled/default': ('configuration', 0o640, RADIUS, b'# synthetic radius config\n'),
    f'{APP}/deploy/mikrotik-hotspot-login/login.html': (
        'template', 0o644, SERVICE, '<html dir="rtl"><title>دخول تجريبي</title></html>\n'.encode()),
    f'{APP}/backend/src/lib/voucher-template-presets.ts': (
        'template', 0o640, SERVICE, 'export const title = "كرت تجريبي";\n'.encode()),
    f'{UPLOAD}/payment-proofs/manual-proof-fixture.png': ('receipt', 0o600, SERVICE, PNG),
    f'{UPLOAD}/payments/payment-proof-fixture.png': ('receipt', 0o640, SERVICE, PNG),
    f'{UPLOAD}/logos/fixture.png': ('asset', 0o644, SERVICE, PNG),
}

class Rejected(Exception):
    pass

def require(condition, code):
    if not condition:
        raise Rejected(code)

def elapsed(start):
    return round((monotonic_ns() - start) / 1_000_000, 3)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def fixture(source):
    for name, (_, mode, owner, data) in FILES.items():
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        if ROOT:
            os.chown(path, *owner)
        path.chmod(mode)
    for name, target in LINKS.items():
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.symlink_to(target)
        if ROOT:
            os.lchown(path, *SERVICE)
    # Include an empty private directory. Normalize to whole-second mtimes
    # because the worker's GNU tar format has one-second resolution.
    (source / APP / 'data').mkdir()
    for i, path in enumerate(sorted(source.rglob('*'))):
        if stat.S_ISDIR(path.lstat().st_mode):
            name = path.relative_to(source).as_posix()
            private = name.startswith((APP, 'var/data/salfanet'))
            radius = name.startswith('etc/freeradius')
            if ROOT:
                os.chown(path, *(SERVICE if private else RADIUS if radius else SYSTEM))
            path.chmod(0o750 if private or radius else 0o755)
        ts = 1700000000 + i
        os.utime(path, (ts, ts), follow_symlinks=False)

def inventory(root):
    rows = {}
    for directory, dirs, files in os.walk(root, followlinks=False):
        for entry in dirs + files:
            path = Path(directory) / entry
            name = path.relative_to(root).as_posix()
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode):
                kind, value = 'link', os.readlink(path)
                require(LINKS.get(name) == value, 'unexpected-link')
            elif stat.S_ISDIR(info.st_mode):
                kind, value = 'directory', None
            else:
                require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, 'file-type')
                kind, value = 'file', (info.st_size, digest(path.read_bytes()))
            rows[name] = (kind, value, stat.S_IMODE(info.st_mode), info.st_uid, info.st_gid, info.st_mtime_ns)
    return rows

def tar(*args):
    # Same archive family as the worker, with no inherited TAR_OPTIONS.
    subprocess.run(['tar', *args], env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'},
                   check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

def restore(archive, checksum, dest, expected):
    require(not dest.is_symlink() and dest.is_dir() and not any(dest.iterdir()), 'destination')
    require(not archive.is_symlink() and archive.is_file(), 'archive')
    require(digest(archive.read_bytes()) == checksum, 'checksum')
    # Validate the exact names and types before GNU tar is allowed to write.
    seen = set()
    with tarfile.open(archive, 'r:') as stream:
        for item in stream:
            name = item.name
            require(name in expected and name not in seen, 'archive-name')
            seen.add(name)
            kind, value, mode, uid, gid, mtime = expected[name]
            if item.issym() or item.islnk():
                require(item.issym() and kind == 'link' and LINKS.get(name) == item.linkname, 'archive-link')
            else:
                require((item.isdir() and kind == 'directory') or
                        (item.isfile() and kind == 'file' and item.size == value[0]), 'archive-type')
            require((item.mode, item.uid, item.gid, item.mtime * 1000000000) ==
                    (mode, uid, gid, mtime), 'archive-metadata')
    require(seen == set(expected), 'archive-incomplete')
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix='extract-') as stage:
        tar('--numeric-owner', '--same-owner' if ROOT else '--no-same-owner',
            '--same-permissions', '--delay-directory-restore', '-xf', archive, '-C', stage)
        require(inventory(Path(stage)) == expected, 'restored-tree')
        os.replace(stage, dest)  # atomic, fails if another writer populated dest

def exercise(base):
    source, dest, archive = base / 'source', base / 'restore', base / 'files.tar'
    fixture(source)
    dest.mkdir()
    start = monotonic_ns()
    expected = inventory(source)
    require({k for k, v in expected.items() if v[0] == 'file'} == set(FILES), 'fixture')
    require({k for k, v in expected.items() if v[0] == 'link'} == set(LINKS), 'fixture-links')
    tar('--numeric-owner', '--format=gnu', '-C', source, '-cf', archive, '--', 'etc', 'var')
    checksum = digest(archive.read_bytes())
    backup_ms = elapsed(start)

    checks = {}
    def reject(label, code, path, sha, target=dest):
        try:
            restore(path, sha, target, expected)
        except Rejected as error:
            require(str(error) == code, 'unexpected-rejection')
            checks[label] = True
        else:
            raise Rejected('unsafe-restore-accepted')

    bad = base / 'bad.tar'
    changed = bytearray(archive.read_bytes())
    changed[len(changed) // 2] ^= 1
    bad.write_bytes(changed)
    reject('corruption', 'checksum', bad, checksum)
    sentinel = dest / 'newer-data'
    sentinel.write_bytes(b'newer')
    reject('nonEmptyDestination', 'destination', archive, checksum)
    require(list(dest.iterdir()) == [sentinel] and sentinel.read_bytes() == b'newer', 'newer-data-lost')
    sentinel.unlink()
    alias = base / 'linked-destination'
    alias.symlink_to(dest, target_is_directory=True)
    reject('destinationSymlink', 'destination', archive, checksum, alias)
    # New outer checksums force the structural checks and, for a valid but
    # altered payload, the staged byte comparison to run independently.
    for label, code in [('symlink','archive-link'), ('hardlink','archive-link'),
                        ('mode','archive-metadata'), ('content','restored-tree')]:
        with tarfile.open(archive, 'r:') as original, tarfile.open(bad, 'w', format=tarfile.GNU_FORMAT) as out:
            for item in original:
                data = original.extractfile(item) if item.isfile() else None
                if item.name == f'{APP}/.env':
                    if label in ('symlink', 'hardlink'):
                        item.type = tarfile.SYMTYPE if label == 'symlink' else tarfile.LNKTYPE
                        item.size, item.linkname, data = 0, '../not-allowed', None
                    elif label == 'mode':
                        item.mode = 0o644
                    else:
                        import io
                        data = io.BytesIO(b'x' * item.size)
                out.addfile(item, data)
        reject(label, code, bad, digest(bad.read_bytes()))
        require(not any(dest.iterdir()), 'partial-restore')
    require(inventory(source) == expected, 'source-changed')
    start = monotonic_ns()
    restore(archive, checksum, dest, expected)
    restore_ms = elapsed(start)
    actual = inventory(dest)
    require(actual == expected, 'final-inventory')
    for key, (_, mode, owner, payload) in FILES.items():
        require((dest / key).read_bytes() == payload and actual[key][2:5] == (mode, *owner), 'final-file')
    return {
        'lab': LAB, 'ok': True, 'synthetic': True, 'backupMs': backup_ms, 'restoreMs': restore_ms,
        'archiveBytes': archive.stat().st_size, 'files': len(FILES),
        'directories': sum(row[0] == 'directory' for row in actual.values()), 'internalLinks': len(LINKS),
        'categories': {k: sum(row[0] == k for row in FILES.values())
                       for k in ('configuration', 'template', 'receipt', 'asset')},
        'distinctOwners': len({v[3] for v in actual.values()}),
        'distinctGroups': len({v[4] for v in actual.values()}),
        'ownershipTest': 'mixed-uid-gid' if ROOT else 'current-uid-gid',
        'exactMatch': ['relativePaths','types','fileBytes','sha256','modes','uid','gid','mtimeNs','linkTargets'],
        'rejected': checks,
    }

def emit(result):
    output = Path(os.path.abspath(sys.argv[1]))
    require(output.suffix == '.json', 'output-name')
    for parent in reversed(output.parents):
        require(not parent.is_symlink(), 'output-link')
        parent.mkdir(exist_ok=True)
    require(not output.is_symlink(), 'output-link')
    if output.exists():
        require(output.is_file() and output.stat().st_size < 16384 and
                json.loads(output.read_text()).get('lab') == LAB, 'output-in-use')
    text = json.dumps(result, sort_keys=True) + '\n'
    with tempfile.TemporaryDirectory(dir=output.parent, prefix='.files-') as tmp:
        staged = Path(tmp) / 'result.json'
        staged.write_text(text)
        os.replace(staged, output)
    print(text, end='')

try:
    with tempfile.TemporaryDirectory(dir='/tmp', prefix='phase5a-files-') as scratch:
        result = exercise(Path(scratch))
except Exception as exc:
    result = {'lab': LAB, 'ok': False, 'restoreMs': None,
              'failure': str(exc) if isinstance(exc, Rejected) else type(exc).__name__}
try:
    emit(result)
except Exception:
    sys.exit('Cannot write file recovery evidence safely.')
if not result['ok']:
    sys.exit(1)
PY
