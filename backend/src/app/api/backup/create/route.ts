import { NextRequest, NextResponse } from 'next/server';
import { createBackup } from '@/server/services/backup.service';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { logActivity } from '@/server/services/activity-log.service';

export async function POST(request: NextRequest) {
  const authCheck = await requireGlobalOperation(requirePermission('settings.edit'));
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;
  const user = session.user as any;

  const slot = workloadGuard.acquire('db_backup', user?.id || 'admin');
  if (!slot.acquired) {
    return NextResponse.json(
      { success: false, error: slot.messageAr },
      { status: 429, headers: { 'Retry-After': String(slot.retryAfterSeconds ?? 15) } },
    );
  }

  try {
    console.log(`[Backup API] User ${user?.username} initiated manual backup`);

    const result = await createBackup('manual');

    await logActivity({
      userId: user?.id,
      username: user?.username || 'admin',
      userRole: user?.role,
      action: 'backup_create',
      description: `إنشاء نسخة احتياطية يدوية (${result.backup.filename})`,
      module: 'system',
      status: 'success',
      request,
      metadata: {
        filename: result.backup.filename,
        filesize: Number(result.backup.filesize),
        encrypted: result.backup.filename.endsWith('.enc'),
      },
    });

    return NextResponse.json({
      success: true,
      filename: result.backup.filename,
      downloadUrl: `/api/backup/download/${result.backup.id}`,
      backup: {
        id: result.backup.id,
        filename: result.backup.filename,
        filesize: Number(result.backup.filesize),
        createdAt: result.backup.createdAt,
      },
    });
  } catch (error: any) {
    console.error('[Backup API] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  } finally {
    slot.release?.();
  }
}
