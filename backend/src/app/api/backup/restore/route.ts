import { NextRequest, NextResponse } from 'next/server';
import { restoreBackup } from '@/server/services/backup.service';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { unlink, mkdir } from 'fs/promises';
import { createWriteStream } from 'fs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import path from 'path';
import os from 'os';

// Allow up to 5 minutes for large restore operations
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  let lease: ReturnType<typeof workloadGuard.acquire> | null = null;
  try {
    const authCheck = await requireGlobalOperation(requirePermission('settings.edit'));
    if (!authCheck.authorized) return authCheck.response;
    const session = authCheck.session;
    const operatorKey = String((session.user as any)?.id || (session.user as any)?.username || 'admin');

    lease = workloadGuard.acquire('db_backup', operatorKey);
    if (!lease.acquired) {
      return NextResponse.json(
        { success: false, error: lease.messageAr },
        { status: 429, headers: { 'Retry-After': String(lease.retryAfterSeconds ?? 15) } },
      );
    }

    console.log(`[Restore API] User ${(session.user as any).username} initiated database restore`);

    const formData = await request.formData();
    const file = formData.get('file') as File;

    if (!file) {
      return NextResponse.json({ success: false, error: 'لم يتم إرفاق ملف النسخة الاحتياطية.' }, { status: 400 });
    }

    const lowerName = file.name.toLowerCase();
    const isEncrypted = lowerName.endsWith('.sql.gz.enc') || lowerName.endsWith('.enc');
    const isGzip = !isEncrypted && (lowerName.endsWith('.sql.gz') || lowerName.endsWith('.gz'));
    const isSql = lowerName.endsWith('.sql');

    if (!isSql && !isGzip && !isEncrypted) {
      return NextResponse.json(
        { success: false, error: 'صيغة الملف غير مدعومة؛ يجب أن يكون الملف بامتداد .sql.gz.enc أو .sql.gz أو .sql' },
        { status: 400 },
      );
    }

    // Stream file to disk to avoid memory spike with large SQL files
    const ext = isEncrypted
      ? '.sql.gz.enc'
      : isGzip
        ? (lowerName.endsWith('.sql.gz') ? '.sql.gz' : '.gz')
        : '.sql';
    const tmpDir = path.join(os.tmpdir(), 'salfanet-restore');
    await mkdir(tmpDir, { recursive: true });
    const tempFilepath = path.join(tmpDir, `restore_temp_${Date.now()}${ext}`);

    const webStream = file.stream();
    const nodeReadable = Readable.fromWeb(webStream as Parameters<typeof Readable.fromWeb>[0]);
    const writeStream = createWriteStream(tempFilepath);
    await pipeline(nodeReadable, writeStream);

    console.log('[Restore API] File uploaded, starting restore...');

    try {
      // restoreBackup transparently handles .sql.gz.enc, .sql.gz/.gz, and .sql
      await restoreBackup(tempFilepath);
    } finally {
      await unlink(tempFilepath).catch(() => {});
    }

    console.log('[Restore API] Database restored successfully');

    return NextResponse.json({
      success: true,
      message: 'تمت استعادة قاعدة البيانات بنجاح.',
    });
  } catch (error: any) {
    console.error('[Restore API] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'تعذرت استعادة قاعدة البيانات.' },
      { status: 500 },
    );
  } finally {
    if (lease && lease.acquired) lease.release?.();
  }
}
