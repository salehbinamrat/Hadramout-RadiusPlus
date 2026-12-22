import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectSource } from './check-source.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
test('source audit checks all roles and reports untracked critical files', () => {
  assert.deepEqual(inspectSource().problems, []);
  const missing = new Set(['frontend/src/app/globals.css','backend/prisma/seeds/ticket-categories.ts',
    'frontend/vps-install/safe-update/journal.mjs', 'backend/prisma/migrations/0_init/migration.sql','frontend/src/lib/invoice-print.ts',
    ...['admin','agent','collector','customer','technician'].map(a => 'mobile/' + a + '_app/lib/main.dart')]);
  const {problems} = inspectSource(root, {has: path => !missing.has(path)});
  assert.equal(problems.length, missing.size);
  for (const path of missing) assert.ok(problems.some(p => p.endsWith(path)), path);
});

function run(script, env = {}) {
  return spawnSync('bash', ['-c', 'source frontend/vps-install/install-app.sh || exit 2\n' + script], {
    cwd:root, encoding:'utf8', input:'', timeout:10000,
    env:{PATH:process.env.PATH, LANG:'C.UTF-8', INSTALL_LOG:'/dev/null', INSTALL_LOG_INITIALIZED:'true', ...env},
  });
}
test('unattended setup requires a password before installation and limits UTF-8 bytes', () => {
  for (const value of ['', 'short', ' '.repeat(15), 'م'.repeat(37)]) {
    assert.equal(run('prepare_initial_admin', {ADMIN_BOOTSTRAP_PASSWORD:value}).status, 1);
  }
  const password = randomBytes(24).toString('hex');
  const r = run('prepare_initial_admin && ! printenv ADMIN_BOOTSTRAP_PASSWORD', {ADMIN_BOOTSTRAP_PASSWORD:password});
  assert.equal(r.status, 0);
  assert.ok(!(r.stdout + r.stderr).includes(password));
});
test('installer requires a successful active administrator query', () => {
  for (const [body, status] of [['return 1',1],['echo 0',1],['echo invalid',1],['echo 2',0]]) {
    assert.equal(run('mysql() { ' + body + '; }\nverify_admin_user').status, status);
  }
});
test('failed setup is propagated and stops all later steps', () => {
  const result = run(`
    copy_application_files() { :; }
    verify_critical_files() { :; }
    create_app_user() { :; }
    create_env_file() { :; }
    install_dependencies() { :; }
    generate_vapid_keys() { :; }
    setup_prisma() { :; }
    seed_database() { return 1; }
    fix_permissions() { exit 42; }
    install_app
  `);
  assert.equal(result.status, 1);
});
test('RADIUS setup substitutes loopback clients only and rejects an incomplete template', t => {
  const dir = mkdtempSync(join(tmpdir(),'radiusplus-clients-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = join(dir, 'clients.conf');
  const key = randomBytes(24).toString('hex');
  const fixture = readFileSync(join(root,'backend/freeradius-config/clients.conf'),'utf8') +
    '\nclient test_nas {\n ipaddr = 192.0.2.1\n secret = NAS_SECRET_PLACEHOLDER\n}\n';
  function apply() {
    return run('source frontend/vps-install/install-freeradius.sh && configure_local_radius_clients "$CLIENTS"',
      {CLIENTS:file, RADIUS_LOCAL_SECRET:key});
  }
  writeFileSync(file, fixture);
  assert.equal(apply().status, 0);
  const output = readFileSync(file, 'utf8');
  assert.equal(output.split(key).length - 1, 2);
  assert.ok(output.replaceAll(key,'LOCAL_RADIUS_SECRET_PLACEHOLDER') === fixture);
  for (const invalid of [fixture.replace('::1\n', '::2\n'),fixture.replace('NAS_SECRET_PLACEHOLDER\n}', 'LOCAL_RADIUS_SECRET_PLACEHOLDER\n}')]) {
    assert.notEqual(invalid,fixture);
    writeFileSync(file, invalid);
    assert.equal(apply().status, 1);
    assert.ok(readFileSync(file,'utf8') === invalid);
  }
});

test('new panel install creates private persistent stores and refuses to adopt existing data',t=>{
  const parent=mkdtempSync(join(tmpdir(),'radiusplus-stores-'));
  t.after(()=>rmSync(parent,{recursive:true,force:true}));
  const setup=()=>run('APP_USER=$(id -un); APP_GROUP=$(id -gn); prepare_radiusplus_storage "$PARENT"',{PARENT:parent});
  const first=setup();
  assert.equal(first.status,0,first.stderr);
  for(const name of ['uploads','baileys_auth','backups','apk','firebase','gradle-cache','print-jobs']){
    assert.equal(run('stat -c %a "$STORE"',{STORE:join(parent,'salfanet',name)}).stdout.trim(),'700');
  }
  const file=join(parent,'salfanet','uploads','keep');
  writeFileSync(file,'existing data');
  assert.notEqual(setup().status,0);
  assert.equal(readFileSync(file,'utf8'),'existing data');
});
