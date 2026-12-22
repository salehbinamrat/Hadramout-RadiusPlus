import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routineUpgrade, protectedPaths } from '../backend/src/server/update-readiness.ts';
import { switchPlan } from './radiusplus-switch-plan.mjs';
import { readFileSync } from 'node:fs';

const base = 'a'.repeat(40);
const target = 'b'.repeat(40);
const schema = 'd2be8bdd991988592dbe2d60f2495e73df95bc92';
const manifest = JSON.parse(readFileSync(new URL('../deploy/migrations-v24.json', import.meta.url)));
const migrations = Object.keys(manifest).slice(9,18).map(name => 'backend/prisma/migrations/' + name + '/migration.sql');
const paths = [...migrations, 'backend/prisma/schema.prisma', 'deploy/check-migration-history.mjs', 'deploy/migrations-v24.json'];
function fixture(initial, newer = [], ancestor = schema) {
  return args => {
    if (args[0] === 'merge-base') {
      assert.deepEqual(args, ['merge-base', schema, target]);
      return ancestor + '\n';
    }
    assert.deepEqual(args.slice(0, 4), ['diff', '--name-only', '--no-renames', '-z']);
    assert.ok([base,schema].includes(args[4]));
    assert.deepEqual(args.slice(5), [target, '--', ...protectedPaths]);
    return (args[4] === base ? initial : newer).map(p => p + '\0').join('');
  };
}
test('routine rehearsal still requires unchanged protected paths', () => {
  assert.equal(switchPlan(fixture([]), base, target), 'routine');
});
test('maintenance rehearsal does not authorize a panel upgrade', () => {
  const git = fixture(paths);
  assert.equal(routineUpgrade(git, base, target), false);
  assert.equal(switchPlan(git, base, target), 'maintenance-9-to-18');
});
test('a partial schema, unrelated revision or changed protected files block the rehearsal', () => {
  for (const git of [fixture(paths.slice(1)), fixture(paths.filter(p => !p.includes('v24_topup_retry'))),
    fixture(paths, [], base),
    fixture(paths, [paths[0]]), fixture([...paths, 'frontend/vps-install/safe-update/worker.sh'])]) {
    assert.throws(() => switchPlan(git, base, target), /separate maintenance/);
  }
});

const uploadRevision = 'ec9c1a74bfb5a3c9e72560ab4b80047035ba3cb9';
const gateway = ['debian-runtime-test.sh','host-readiness-test.sh','host-readiness.sh','nginx-fixture-test.sh']
  .map(file => 'frontend/vps-install/safe-update/' + file);
function uploadFixture({ newChanges = [], middle = gateway, linked = true, ancestor = schema } = {}) {
  return args => {
    if (args[0] === 'merge-base') {
      if (args[1] === schema && args[2] === uploadRevision) return ancestor;
      if (args[1] === uploadRevision && args[2] === target) return linked ? uploadRevision : base;
      return schema;
    }
    const list = args[4] === base ? [...paths, ...gateway] : args[4] === schema ? middle : newChanges;
    if (args[4] === uploadRevision) {
      for (const path of [...protectedPaths, 'deploy/nginx', 'backend/tests/attachment-proxy-runtime-fixture.mjs']) {
        assert.ok(args.includes(path));
      }
      assert.equal(args[5], target);
    }
    return list.map(p => p + '\0').join('');
  };
}
test('gateway rehearsal requires both pinned ancestors and keeps panel approval blocked', () => {
  assert.equal(routineUpgrade(uploadFixture(), base, target), false);
  assert.equal(switchPlan(uploadFixture(), base, target), 'maintenance-9-to-18-uploads');
});
test('no gateway rehearsal for missing ancestors, changed mode/content, partial or extra protected inputs', () => {
  for (const params of [
    {linked:false}, {ancestor:base}, {newChanges:[gateway[0]]}, {newChanges:['deploy/nginx/uploads.inc']},
    {newChanges:[paths[0]]}, {middle:gateway.slice(1)}, {middle:[...gateway, 'frontend/vps-install/safe-update/worker.sh']},
  ]) assert.throws(() => switchPlan(uploadFixture(params), base, target), /separate maintenance/);
});

test('a nineteenth migration without the pinned rehearsal is never routine', () => {
  const update = 'backend/prisma/migrations/' + Object.keys(manifest)[18] + '/migration.sql';
  const git = fixture([...migrations,update,...paths.slice(-3)]);
  assert.equal(routineUpgrade(git,base,target),false);
  assert.throws(()=>switchPlan(git,base,target),/separate maintenance/);
});

test('a modified RADIUS site cannot select a routine or an older maintenance rehearsal', () => {
  const supervisor = 'd02a6e151296b0f60131f7db7a51be4d70ae8590';
  const revision = 'e005b0a8f365d3b8843a94fd6dd974e611f400f3';
  const sites = ['available', 'enabled'].map(dir => 'backend/freeradius-config/sites-' + dir + '/default');
  for (const { parent = supervisor, tip = revision, pinned = sites, later = [] } of [
    { parent:base }, { tip:base }, { pinned:sites.slice(1) },
    { pinned:[...sites, 'backend/prisma/schema.prisma'] },
    { later:[sites[0]] }, { later:['deploy/nginx/extra.conf'] },
    { later:['frontend/vps-install/safe-update/worker.sh'] },
  ]) {
    const git = args => {
      if (args[0] === 'merge-base') return args[1] === supervisor ? parent : tip;
      const from = args[4];
      if (from !== base) {
        assert.ok(args.includes('deploy/nginx'));
        assert.ok(protectedPaths.every(p => args.includes(p)));
      }
      return (from === base ? sites : from === supervisor ? pinned : later).map(p => p + '\0').join('');
    };
    assert.equal(routineUpgrade(git, base, target), false);
    assert.throws(() => switchPlan(git, base, target), /separate maintenance/);
  }
});

test('RP-01 rejects a different installer blob, wrong mode, missing file or an additional gateway change', () => {
  const path = 'frontend/vps-install/install-nginx.sh';
  const pinned = '9dd22920f1f6a64d70058d56ec5b310bbc915045';
  const site = 'backend/freeradius-config/sites-enabled/default';
  for (const [entry, extra] of [
    ['', ''], ['100644 blob ' + pinned, ''], ['100755 blob ' + target, ''],
    ['100755 blob ' + pinned, 'deploy/nginx/uploads.inc\0'],
  ]) {
    let reads = 0;
    const git = args => {
      if (args[0] === 'ls-tree') {
        assert.deepEqual(args, ['ls-tree', '-z', target, '--', path]);
        reads++;
        return entry ? entry + '\t' + path + '\0' : '';
      }
      assert.equal(args[0], 'diff');
      return args[4] === base ? site + '\0' : extra + path + '\0';
    };
    assert.throws(() => switchPlan(git, base, target), /separate maintenance/);
    assert.equal(reads, extra ? 0 : 1);
  }
});
