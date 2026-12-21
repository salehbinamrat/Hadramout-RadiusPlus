import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { getAllCronStatuses } from '@/server/cron/jobs';

export async function GET() {
  try {
    const authCheck = await requirePermission('settings.view', 'global');
    if (!authCheck.authorized) return authCheck.response;

    const jobs = await getAllCronStatuses();
    return NextResponse.json({ success: true, jobs });
  } catch {
    console.error('Failed to read cron status');
    return NextResponse.json(
      { success: false, error: 'تعذّر جلب حالة المهام.' },
      { status: 500 }
    );
  }
}
