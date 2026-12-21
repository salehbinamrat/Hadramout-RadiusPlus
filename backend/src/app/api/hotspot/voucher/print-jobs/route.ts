import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { preparePrintStock } from '@/server/services/voucher-print-stock';
import { voucherPrintJobManager } from '@/server/services/voucher-print-job.service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/hotspot/voucher/print-jobs
 * Lists resumable batch print/export jobs owned by the caller (or all for SUPER_ADMIN).
 */
export async function GET() {
  const auth = await requirePermission('vouchers.view');
  if (!auth.authorized) return auth.response;

  const operatorScope = await resolveSessionOperatorScope(auth.session);
  if (operatorScope.isDenied) {
    return NextResponse.json({ success: false, error: 'ليس لديك صلاحية عرض مهام الطباعة.' }, { status: 403 });
  }

  const jobs = voucherPrintJobManager.listJobs(auth.userId, operatorScope);
  return NextResponse.json({ success: true, jobs });
}

/**
 * POST /api/hotspot/voucher/print-jobs
 * Creates a snapshotted, persistent, chunked (<=500/chunk or <=150 for large raster templates)
 * batch print or CSV export job for up to 25,000 vouchers in a single command, with
 * SHA-256 payload-bound idempotency key support and strict OperatorScope isolation.
 */
export async function POST(request: NextRequest) {
  const auth = await requirePermission('vouchers.view');
  if (!auth.authorized) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      (body.routerId != null && (typeof body.routerId !== 'string' || !body.routerId.trim() || body.routerId.trim() !== body.routerId)) ||
      (body.voucherIds != null && !Array.isArray(body.codes))) {
    return NextResponse.json({ success: false, error: 'بيانات الطلب غير صالحة.' }, { status: 400 });
  }

  const operatorScope = await resolveSessionOperatorScope(auth.session);
  if (operatorScope.isDenied) {
    return NextResponse.json({ success: false, error: 'ليس لديك صلاحية إنشاء مهمة طباعة.' }, { status: 403 });
  }

  const requestedRouterId = typeof body.routerId === 'string' && body.routerId !== 'all' ? body.routerId : null;
  const scopeCheck = intersectRouterScope(operatorScope, requestedRouterId, 'routerId');
  if (!scopeCheck.allowed) {
    return NextResponse.json({ success: false, error: 'ليس لديك صلاحية طباعة كروت هذه الشبكة.' }, { status: 403 });
  }

  const idempotencyKey =
    request.headers.get('idempotency-key') ||
    (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : null);

  try {
    const stock = await preparePrintStock(body, operatorScope, requestedRouterId);

    // Detect large raster background on selected template so chunk size auto-clamps safely
    let hasLargeRasterBackground = false;
    const cleanTemplateId = typeof body.templateId === 'string' && body.templateId.trim() ? body.templateId.trim() : null;
    if (cleanTemplateId && body.format !== 'csv' && body.format !== 'xlsx') {
      const tpl = await prisma.voucherTemplate.findUnique({
        where: { id: cleanTemplateId },
        select: { htmlTemplate: true, backgroundImage: true },
      });
      if ((tpl?.htmlTemplate.length ?? 0) + (tpl?.backgroundImage?.length ?? 0) > 100_000) {
        hasLargeRasterBackground = true;
      }
    }

    const { job, reused } = voucherPrintJobManager.createJob({
      ownerUserId: auth.userId,
      operatorScope,
      ...stock,
      routerId: requestedRouterId,
      templateId: cleanTemplateId,
      paper: typeof body.paper === 'string' ? body.paper : 'a4',
      format: typeof body.format === 'string' ? body.format : 'html',
      chunkSize: typeof body.chunkSize === 'number' ? body.chunkSize : 500,
      hasLargeRasterBackground,
      idempotencyKey,
    });

    return NextResponse.json(
      {
        success: true,
        reused,
        job,
        message: reused
          ? 'تم استرجاع مهمة الطباعة الحالية بنفس مفتاح عدم التكرار.'
          : `تم تجهيز مهمة الطباعة لعدد ${job.totalVouchers.toLocaleString('en-US')} كرت في ${job.totalChunks} جزء.`,
      },
      { status: reused ? 200 : 201 },
    );
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'FORBIDDEN') return NextResponse.json({ success: false, error: err.message }, { status: 403 });
    if (err.code === 'VALIDATION') return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    if (err.code === 'CONFLICT') return NextResponse.json({ success: false, error: err.message }, { status: 409 });
    console.error('[PrintJobs POST] error:', error);
    return NextResponse.json({ success: false, error: 'تعذر إنشاء مهمة الطباعة.' }, { status: 500 });
  }
}
