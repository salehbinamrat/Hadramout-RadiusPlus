import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';

export const dynamic = 'force-dynamic';

/** Do not delete local users merely because their names are absent from central RADIUS. */
export async function POST() {
  const auth = await requirePermission('vouchers.delete');
  if (!auth.authorized) return auth.response;
  return NextResponse.json({ success: false, error: 'التنظيف المحلي متوقف لحماية الحسابات الشخصية حتى التحقق من ملكيتها',
    totalRemoved: 0, dryRun: true }, { status: 409 });
}
