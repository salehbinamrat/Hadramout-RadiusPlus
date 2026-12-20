import { NextRequest, NextResponse } from 'next/server';
import { getBackupHistory, createBackup } from '@/server/services/backup.service';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { workloadGuard } from '@/server/runtime/workload-guard';

/**
 * GET /api/backup
 * Get list of all backups
 */
export async function GET(_request: NextRequest) {
  try {
    const authCheck = await requireGlobalOperation(requirePermission('settings.view'));
    if (!authCheck.authorized) return authCheck.response;

    const backups = await getBackupHistory(50);

    const serializedBackups = backups.map((item) => ({
      ...item,
      filesize: Number(item.filesize),
    }));

    return NextResponse.json({
      success: true,
      backups: serializedBackups,
    });
  } catch (error: any) {
    console.error('[Backup API] GET Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 },
    );
  }
}

/**
 * POST /api/backup
 * Create a new backup (protected by workloadGuard to prevent concurrent DB pressure)
 */
export async function POST(_request: NextRequest) {
  let lease: ReturnType<typeof workloadGuard.acquire> | null = null;
  try {
    const authCheck = await requireGlobalOperation(requirePermission('settings.edit'));
    if (!authCheck.authorized) return authCheck.response;

    const operatorKey = String((authCheck.session?.user as any)?.id || 'admin');
    lease = workloadGuard.acquire('db_backup', operatorKey);
    if (!lease.acquired) {
      return NextResponse.json(
        { success: false, error: lease.messageAr },
        { status: 429, headers: { 'Retry-After': String(lease.retryAfterSeconds ?? 15) } },
      );
    }

    const result = await createBackup('manual');

    return NextResponse.json({
      success: true,
      backup: result.backup
        ? {
            ...result.backup,
            filesize: Number(result.backup.filesize),
          }
        : null,
    });
  } catch (error: any) {
    console.error('[Backup API] POST Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 },
    );
  } finally {
    if (lease && lease.acquired) lease.release?.();
  }
}
