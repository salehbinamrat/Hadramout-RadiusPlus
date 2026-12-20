// Select a test in the disposable Debian fixture. This is never an update
// authorization. The panel, publisher and privileged worker still require
// a routine upgrade with unchanged protected paths.
import { protectedPaths, routineUpgrade } from '../backend/src/server/update-readiness.ts';

// The manual top-up retry schema commit pins file contents, modes and the reviewed schema.
// Any further change to protected files needs a separate migration plan.
const schemaRevision = 'd2be8bdd991988592dbe2d60f2495e73df95bc92';
const expected = [
  'backend/prisma/migrations/20261219003000_v24_voucher_batches_and_numbers/migration.sql',
  'backend/prisma/migrations/20261219004000_v24_session_reads_and_invoice_terms/migration.sql',
  'backend/prisma/migrations/20261219004500_v24_preserve_closed_session_start/migration.sql',
  'backend/prisma/migrations/20261220001000_v24_topup_requests/migration.sql',
  'backend/prisma/migrations/20261220002000_v24_network_inventory/migration.sql',
  'backend/prisma/migrations/20261220003000_v24_voucher_code_history/migration.sql',
  'backend/prisma/migrations/20261220004000_v24_starlink_links/migration.sql',
  'backend/prisma/migrations/20261220005000_v24_voucher_pause/migration.sql',
  'backend/prisma/migrations/20261220006000_v24_topup_retry/migration.sql',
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
  return 'maintenance-9-to-18';
}
