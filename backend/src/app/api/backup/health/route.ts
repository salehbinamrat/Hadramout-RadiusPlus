import { NextRequest, NextResponse } from 'next/server';
import { getDatabaseHealth } from '@/server/services/backup.service';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';

export async function GET(_request: NextRequest) {
  try {
    const authCheck = await requireGlobalOperation(requirePermission('settings.view'));
    if (!authCheck.authorized) return authCheck.response;
    const session = authCheck.session;

    if (session.user.role !== 'SUPER_ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const healthData = await getDatabaseHealth();

    return NextResponse.json(healthData);
  } catch (error: any) {
    console.error('[Health API] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
