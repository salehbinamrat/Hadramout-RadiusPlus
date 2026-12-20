import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { buildQualityReport } from '@/server/services/network/topology-health.service';

/** GET /api/network/quality — data quality report for the FTTH records (read-only). */
export async function GET() {
  const authCheck = await requireGlobalOperation(requirePermission('network.view'));
  if (!authCheck.authorized) return authCheck.response;
  try {
    const data = await buildQualityReport();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('Network quality error:', error);
    return NextResponse.json({ success: false, error: 'تعذر إنشاء تقرير جودة البيانات' }, { status: 500 });
  }
}
