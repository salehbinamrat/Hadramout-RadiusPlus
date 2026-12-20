// Offline reconciliation only. Use an explicit read-only account on a restored copy.
import { PrismaClient } from '@prisma/client';
import { legacyTopupReport } from '../src/server/finance/legacy-topup-report';

async function main() {
  const url = process.env.TOPUP_REVIEW_DATABASE_URL;
  if (!url) throw Error('Missing review connection');
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const report = await db.$transaction(tx => legacyTopupReport(tx), { isolationLevel: 'RepeatableRead', timeout: 120000 });
    console.log(JSON.stringify(report, null, 2));
    if (report.issues.length || report.difference) process.exitCode = 2;
  } finally {
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error('تعذّرت المطابقة. راجع اتصال TOPUP_REVIEW_DATABASE_URL بصلاحية القراءة على النسخة المستعادة.');
  process.exitCode = 1;
});
