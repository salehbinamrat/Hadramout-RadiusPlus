import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const script = 'scripts/radius-24-preflight.py';

test('24.0.4 preflight rejects non-NAS arguments before any database access', () => {
  for (const address of ['127.0.0.1', '0.0.0.0', '224.0.0.1', '192.0.2.7/24', 'host.invalid']) {
    const result = spawnSync('python3', ['-IB', script, address], { encoding: 'utf8' });
    assert.equal(result.status, 2, result.stderr);
    assert.doesNotMatch(result.stdout, /REVISION/);
  }
});

test('read-only preflight checks the installed manifest, SQL rows, aliases and keys without disclosing them', () => {
  const run = spawnSync('python3', ['-IB', '-'], {
    encoding: 'utf8',
    input: String.raw`
import contextlib, hashlib, io, json, runpy, tempfile
from pathlib import Path
from unittest.mock import patch

review = runpy.run_path('scripts/radius-24-preflight.py')['review']
m = review.__globals__
manifest = dict(list(json.loads(Path('deploy/migrations-v24.json').read_text()).items())[:25])
ip = '192.0.2.7'
key = 'only-in-fixture'
digest = hashlib.sha256(key.encode()).hexdigest()
nas = ip + '\t1\tradius\t' + digest + '\n'
migration = ''.join(name+'\t'+value+'\t1\t20261222103400.000000\n' for name,value in manifest.items())
open_sessions = 0
def command(args):
    if args[0] == '/usr/bin/systemctl':
        assert args[1:] == ['is-active','freeradius']
        return 'active'
    assert args[:3] == ['/usr/bin/mariadb','--no-defaults','--protocol=socket']
    assert '--database=fixture' in args
    assert key not in str(args) and 'env-private' not in str(args)
    sql = args[-1]
    assert sql.startswith('--execute=START TRANSACTION READ ONLY; SET STATEMENT max_statement_time=3 FOR SELECT ')
    assert sql.count(';') == 3 and sql.endswith('; ROLLBACK;')
    if 'FROM _prisma_migrations' in sql:
        return migration
    if 'FROM nas' in sql:
        assert ip in sql and 'LIMIT 2' in sql
        return nas
    assert 'FROM radacct WHERE acctstoptime IS NULL' in sql
    return str(open_sessions) + '\n'

def report():
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = review(ip)
    text = out.getvalue()
    assert all(v not in text for v in [ip, key, digest, 'env-private'])
    assert result == 1
    return {line.split(' | ')[1] for line in text.splitlines() if line.startswith('مطابق | ')}

with tempfile.TemporaryDirectory() as folder, patch('os.access', return_value=False):
    root = Path(folder)
    read = m['read']
    def isolated(path, *args):
        if root not in path.parents:
            raise FileNotFoundError()
        return read(path, *args)
    m.update(APP=root, FR=root, read=isolated, command=command, boot_marker=lambda: False)
    for child in ['.git/refs/heads','deploy','mods-enabled','clients.d']:
        (root / child).mkdir(parents=True)
    (root / '.git/HEAD').write_text('ref: refs/heads/main\n')
    (root / '.git/refs/heads/main').write_text(m['BASE'])
    (root / 'deploy/migrations-v24.json').write_text(json.dumps(manifest,indent=2)+'\n')
    url = 'DATABASE_URL=mysql://fixture:env-private@localhost/fixture'
    (root / '.env').write_text(url+'?connection_limit=10')
    (root / 'mods-enabled/sql').write_text('port=3306\nserver="localhost"\nradius_db="fixture"\nread_clients=no\n')
    (root / 'clients.conf').write_text('$INCLUDE clients.d/\n')
    client = root / 'clients.d/nas-from-db.conf'
    block = 'client nas_test {\n ipaddr = '+ip+'\n secret = '+key+'\n}\n'
    client.write_text(block)
    assert report() == set('REVISION HISTORY SQL RADIUS NAS CLIENT LOCAL_KEY DRAIN'.split())
    client.write_text(block.replace(key,'different'))
    assert 'LOCAL_KEY' not in report()
    client.write_text(block.replace('}', ' ipaddr = 192.0.2.8\n}'))
    assert 'CLIENT' not in report()
    client.write_text(block)
    open_sessions = 1
    nas += nas
    migration = migration.replace('\t1\t','\t0\t',1)
    assert not report().intersection(['NAS','LOCAL_KEY','DRAIN','HISTORY'])
    (root / '.env').write_text(url+'?%73ocket=/other')
    assert 'SQL' not in report()
    (root / '.env').write_text(url.replace('localhost','remote.invalid'))
    assert 'SQL' not in report()
`,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, '');
});
