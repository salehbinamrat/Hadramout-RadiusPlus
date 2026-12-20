import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { createReadStream } from 'fs';
import { stat } from 'fs/promises';
import { Readable } from 'stream';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requireGlobalOperation(requirePermission('settings.view'));
    if (!authCheck.authorized) return authCheck.response;
    const session = authCheck.session;

    const { id } = await params;

    const backup = await prisma.backupHistory.findUnique({
      where: { id },
    });

    if (!backup || !backup.filepath) {
      return NextResponse.json({ success: false, error: 'النسخة الاحتياطية غير موجودة.' }, { status: 404 });
    }

    const fileStat = await stat(backup.filepath);
    const lowerName = backup.filename.toLowerCase();
    const contentType = lowerName.endsWith('.enc')
      ? 'application/octet-stream'
      : lowerName.endsWith('.gz')
        ? 'application/gzip'
        : 'application/sql';

    console.log(`[Download API] User ${(session.user as any).username} streaming backup ${backup.filename}`);

    // Stream directly from disk to avoid loading large database dumps into Node heap
    const nodeStream = createReadStream(backup.filepath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;

    return new NextResponse(webStream, {
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${backup.filename.replace(/["\r\n]/g, '')}"`,
        'Content-Length': String(fileStat.size),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error: any) {
    console.error('[Download API] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'تعذر تنزيل النسخة الاحتياطية.' },
      { status: 500 },
    );
  }
}
