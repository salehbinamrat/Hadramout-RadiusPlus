import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import {
  MAX_PRINT_JOB_VOUCHERS,
  voucherPrintJobManager,
} from '@/server/services/voucher-print-job.service';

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
  if (!body || typeof body !== 'object') {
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
    let voucherCodes: string[] = [];

    if (Array.isArray(body.codes) && body.codes.length > 0) {
      const requestedCodes = body.codes
        .filter((c: unknown): c is string => typeof c === 'string' && c.trim().length > 0)
        .slice(0, MAX_PRINT_JOB_VOUCHERS + 1);

      if (requestedCodes.length > MAX_PRINT_JOB_VOUCHERS) {
        return NextResponse.json(
          { success: false, error: `الحد الأقصى لمهمة الطباعة الواحدة هو ${MAX_PRINT_JOB_VOUCHERS.toLocaleString('en-US')} كرت.` },
          { status: 400 },
        );
      }

      const rows = await prisma.hotspotVoucher.findMany({
        where: {
          ...(scopeCheck.where as Record<string, unknown>),
          code: { in: requestedCodes },
        },
        select: { code: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const allowedSet = new Set(rows.map((r) => r.code));
      voucherCodes = requestedCodes.filter((c: string) => allowedSet.has(c));
    } else {
      const where: Record<string, unknown> = {
        ...(scopeCheck.where as Record<string, unknown>),
      };
      if (body.batchCode && body.batchCode !== 'all') where.batchCode = String(body.batchCode);
      if (body.profileId && body.profileId !== 'all') where.profileId = String(body.profileId);
      if (body.agentId && body.agentId !== 'all') where.agentId = String(body.agentId);
      if (body.status && body.status !== 'all') {
        where.status = String(body.status);
      } else {
        where.status = 'WAITING';
      }

      const rows = await prisma.hotspotVoucher.findMany({
        where: where as any,
        select: { code: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: MAX_PRINT_JOB_VOUCHERS + 1,
      });

      if (rows.length > MAX_PRINT_JOB_VOUCHERS) {
        return NextResponse.json(
          {
            success: false,
            error: `عدد الكروت المطابقة يتجاوز الحد الأقصى (${MAX_PRINT_JOB_VOUCHERS.toLocaleString('en-US')} كرت). يرجى تصفية الدفعة أو الباقة.`,
          },
          { status: 400 },
        );
      }
      voucherCodes = rows.map((r) => r.code);
    }

    // Detect large raster background on selected template so chunk size auto-clamps safely
    let hasLargeRasterBackground = false;
    const cleanTemplateId = typeof body.templateId === 'string' && body.templateId.trim() ? body.templateId.trim() : null;
    if (cleanTemplateId && (body.format !== 'csv')) {
      const tpl = await prisma.voucherTemplate.findUnique({
        where: { id: cleanTemplateId },
        select: { htmlTemplate: true },
      });
      if (tpl?.htmlTemplate && tpl.htmlTemplate.length > 100_000) {
        hasLargeRasterBackground = true;
      }
    }

    const { job, reused } = voucherPrintJobManager.createJob({
      ownerUserId: auth.userId,
      operatorScope,
      voucherCodes,
      batchCode: typeof body.batchCode === 'string' ? body.batchCode : null,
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
