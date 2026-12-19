import { NextRequest, NextResponse } from 'next/server';
import { requireAnyPermission } from '@/server/middleware/api-auth';
import { runPppoeSessionSync, runHotspotSync } from '@/server/cron/additional-jobs';
import { sessionSyncResponse, type SessionSyncResults } from '@/server/services/radius/session-sync-response';

export async function POST(request: NextRequest) {
  const authCheck = await requireAnyPermission(['customers.isolate', 'network.edit']);
  if (!authCheck.authorized) return authCheck.response;

  const type = request.nextUrl.searchParams.get('type') || 'all';
  if (!['pppoe', 'hotspot', 'all'].includes(type)) {
    return NextResponse.json({ success: false, error: 'نوع المزامنة غير صالح.' }, { status: 400 });
  }

  try {
    const results: SessionSyncResults = {};
    if (type !== 'hotspot') results.pppoe = await runPppoeSessionSync();
    if (type !== 'pppoe') results.hotspot = await runHotspotSync();

    const { body, status } = sessionSyncResponse(results);
    return NextResponse.json(body, { status });
  } catch {
    return NextResponse.json({ success: false, error: 'تعذّر إكمال مزامنة الجلسات.' }, { status: 500 });
  }
}
