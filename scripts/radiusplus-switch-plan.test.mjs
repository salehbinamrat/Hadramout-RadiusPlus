import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routineUpgrade, protectedPaths } from '../backend/src/server/update-readiness.ts';
import { switchPlan } from './radiusplus-switch-plan.mjs';
import { readFileSync } from 'node:fs';

const base = 'a'.repeat(40);
const target = 'b'.repeat(40);
const schema = 'd2be8bdd991988592dbe2d60f2495e73df95bc92';
const manifest = JSON.parse(readFileSync(new URL('../deploy/migrations-v24.json', import.meta.url)));
const migrations = Object.keys(manifest).slice(9).map(name => 'backend/prisma/migrations/' + name + '/migration.sql');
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
