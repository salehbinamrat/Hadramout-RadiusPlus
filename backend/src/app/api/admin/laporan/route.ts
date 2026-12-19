import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { prisma } from '@/server/db/client';
import { readLaporan, ReportError } from '@/server/finance/laporan';

export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('reports.view');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);

  const reportSlot = workloadGuard.acquire('report_export', operatorScope.userId || 'laporan');
  if (!reportSlot.acquired) {
    return NextResponse.json(
      { error: reportSlot.messageAr },
      { status: 429, headers: { 'Retry-After': String(reportSlot.retryAfterSeconds ?? 4) } },
    );
  }

  try {
    const data = await readLaporan(prisma, operatorScope, new URL(request.url).searchParams, { allowLegacy: true });
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof ReportError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('[LAPORAN API] Error:', error);
    return NextResponse.json({ error: 'تعذّر إنشاء التقرير.' }, { status: 500 });
  } finally {
    reportSlot.release?.();
  }
}
