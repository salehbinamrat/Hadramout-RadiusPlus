// Select a test in the disposable Debian fixture. This is never an update
// authorization. The panel, publisher and privileged worker still require
// a routine upgrade with unchanged protected paths.
import { protectedPaths, routineUpgrade } from '../backend/src/server/update-readiness.ts';

// The phase 3 source commit pins file contents, modes and the reviewed schema.
// Any further change to protected files needs a separate migration plan.
const schemaRevision = '78d6daa887b8090c6356b57a42590b3aff2f21db';
const expected = [
  'backend/prisma/migrations/20261219003000_v24_voucher_batches_and_numbers/migration.sql',
  'backend/prisma/migrations/20261219004000_v24_session_reads_and_invoice_terms/migration.sql',
  'backend/prisma/migrations/20261219004500_v24_preserve_closed_session_start/migration.sql',
  'backend/prisma/schema.prisma',
  'deploy/check-migration-history.mjs',
  'deploy/migrations-v24.json',
];

export function switchPlan(git, baseline, target) {
  if (routineUpgrade(git, baseline, target)) return 'routine';
  const changed = git(['diff', '--name-only', '--no-renames', '-z', baseline, target, '--', ...protectedPaths]);
  if (changed !== expected.join('\0') + '\0' ||
      git(['merge-base', schemaRevision, target]).trim() !== schemaRevision ||
      !routineUpgrade(git, schemaRevision, target)) {
    throw new Error('Requires separate maintenance qualification');
  }
  return 'maintenance-9-to-12';
}
