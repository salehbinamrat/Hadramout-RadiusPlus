import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope, sanitizeCsvCell } from '@/server/auth/tenant-scope';
import { printVoucherHtml } from '@/server/services/voucher-print.service';
import { voucherPrintJobManager } from '@/server/services/voucher-print-job.service';
import { workloadGuard } from '@/server/runtime/workload-guard';

export const dynamic = 'force-dynamic';

/**
 * GET /api/hotspot/voucher/print-jobs/[id]
 * - Without query params: returns job status and chunk manifest.
 * - With `?download=all-csv`: streams a single unified formula-safe CSV for all snapshot vouchers.
 * - With `?chunk=N`: renders and returns chunk N (<=500 vouchers) as printable HTML or formula-safe CSV.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requirePermission('vouchers.view');
  if (!auth.authorized) return auth.response;

  const { id } = await context.params;
  const operatorScope = await resolveSessionOperatorScope(auth.session);
  const { searchParams } = new URL(request.url);
  const chunkParam = searchParams.get('chunk');
  const downloadParam = searchParams.get('download');

  try {
    if (downloadParam === 'all-csv') {
      const { job, codes } = voucherPrintJobManager.getSnapshotCodes(id, auth.userId, operatorScope);
      const scopeCheck = intersectRouterScope(operatorScope, job.routerId, 'routerId');
      if (!scopeCheck.allowed) {
        return NextResponse.json(
          { success: false, error: 'ليس لديك صلاحية تنزيل كروت هذه الشبكة.' },
          { status: 403 },
        );
      }

      const slot = workloadGuard.acquire('voucher_print', String(job.routerId || auth.userId));
      if (!slot.acquired) {
        return NextResponse.json(
          { success: false, error: slot.messageAr },
          { status: 429, headers: { 'Retry-After': String(slot.retryAfterSeconds ?? 3) } },
        );
      }

      try {
        const encoder = new TextEncoder();
        const BATCH = 500;
        const chunksOut: Uint8Array[] = [
          encoder.encode('\uFEFFcode,password,voucherType,batchCode,profileName,status\n'),
        ];
        for (let offset = 0; offset < codes.length; offset += BATCH) {
          const slice = codes.slice(offset, offset + BATCH);
          const rows = await prisma.hotspotVoucher.findMany({
            where: {
              ...(scopeCheck.where as Record<string, unknown>),
              code: { in: slice },
            },
            include: { profile: { select: { name: true, sellingPrice: true } } },
          });
          if (rows.length < slice.length) {
            return NextResponse.json(
              {
                success: false,
                error: `تعذر تصدير الملف الموحد لأن ${slice.length - rows.length} كرت مفقود أو خارج الصلاحية الحالية.`,
              },
              { status: 409 },
            );
          }
          const byCode = new Map(rows.map((r) => [r.code, r]));
          let block = '';
          for (const code of slice) {
            const v = byCode.get(code)!;
            block +=
              [
                v.code,
                v.password || '',
                v.voucherType || 'same',
                v.batchCode || '',
                v.profile?.name || '',
                v.status,
              ]
                .map((cell) => sanitizeCsvCell(cell))
                .join(',') + '\n';
          }
          chunksOut.push(encoder.encode(block));
        }

        voucherPrintJobManager.markAllChunksCompleted(id);
        const totalLength = chunksOut.reduce((sum, arr) => sum + arr.byteLength, 0);
        const combined = new Uint8Array(totalLength);
        let pos = 0;
        for (const part of chunksOut) {
          combined.set(part, pos);
          pos += part.byteLength;
        }

        return new NextResponse(combined, {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="vouchers-${id}-all-${codes.length}.csv"`,
            'Cache-Control': 'no-store',
          },
        });
      } finally {
        slot.release?.();
      }
    }

    if (chunkParam === null) {
      const job = voucherPrintJobManager.getJob(id, auth.userId, operatorScope);
      return NextResponse.json({ success: true, job });
    }

    const chunkIndex = Number.parseInt(chunkParam, 10);
    const { job, codes } = voucherPrintJobManager.getChunkSlice(id, chunkIndex, auth.userId, operatorScope);

    const slot = workloadGuard.acquire('voucher_print', String(job.routerId || auth.userId));
    if (!slot.acquired) {
      return NextResponse.json(
        { success: false, error: slot.messageAr },
        { status: 429, headers: { 'Retry-After': String(slot.retryAfterSeconds ?? 3) } },
      );
    }

    try {
      if (job.format === 'csv') {
        const scopeCheck = intersectRouterScope(operatorScope, job.routerId, 'routerId');
        if (!scopeCheck.allowed) {
          voucherPrintJobManager.markChunkResult(id, chunkIndex, {
            ok: false,
            error: 'FORBIDDEN_SCOPE',
          });
          return NextResponse.json(
            { success: false, error: 'ليس لديك صلاحية تصدير كروت هذه الشبكة.' },
            { status: 403 },
          );
        }
        const rows = await prisma.hotspotVoucher.findMany({
          where: {
            ...(scopeCheck.where as Record<string, unknown>),
            code: { in: codes },
          },
          include: { profile: { select: { name: true, sellingPrice: true } } },
        });
        if (rows.length < codes.length) {
          const missingCount = codes.length - rows.length;
          voucherPrintJobManager.markChunkResult(id, chunkIndex, {
            ok: false,
            error: `MISSING_VOUCHERS:${missingCount}`,
          });
          return NextResponse.json(
            {
              success: false,
              error: `تعذر إكمال الجزء لأن ${missingCount} كرت مفقود أو محذوف أو خارج الصلاحية الحالية.`,
            },
            { status: 409 },
          );
        }
        const byCode = new Map(rows.map((r) => [r.code, r]));
        let csv = '\uFEFFcode,password,voucherType,batchCode,profileName,status\n';
        for (const code of codes) {
          const v = byCode.get(code)!;
          csv +=
            [
              v.code,
              v.password || '',
              v.voucherType || 'same',
              v.batchCode || '',
              v.profile?.name || '',
              v.status,
            ]
              .map((cell) => sanitizeCsvCell(cell))
              .join(',') + '\n';
        }
        voucherPrintJobManager.markChunkResult(id, chunkIndex, { ok: true });
        return new NextResponse(csv, {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="vouchers-${id}-part-${chunkIndex + 1}.csv"`,
            'Cache-Control': 'no-store',
          },
        });
      }

      const res = await printVoucherHtml(
        {
          codes,
          paper: job.paper,
          templateId: job.templateId || undefined,
        },
        undefined,
        operatorScope,
      );
      if (res.ok) {
        voucherPrintJobManager.markChunkResult(id, chunkIndex, { ok: true });
      } else {
        voucherPrintJobManager.markChunkResult(id, chunkIndex, {
          ok: false,
          error: `HTTP ${res.status}`,
        });
      }
      return res;
    } finally {
      slot.release?.();
    }
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'FORBIDDEN') return NextResponse.json({ success: false, error: err.message }, { status: 403 });
    if (err.code === 'NOT_FOUND') return NextResponse.json({ success: false, error: err.message }, { status: 404 });
    if (err.code === 'VALIDATION') return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    if (err.code === 'CONFLICT') return NextResponse.json({ success: false, error: err.message }, { status: 409 });
    console.error('[PrintJobs GET chunk] error:', error);
    return NextResponse.json({ success: false, error: 'تعذر معالجة جزء الطباعة.' }, { status: 500 });
  }
}

/**
 * PATCH /api/hotspot/voucher/print-jobs/[id]
 * Supports `{ action: 'cancel' | 'retry' }` for resumable job control.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requirePermission('vouchers.view');
  if (!auth.authorized) return auth.response;

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action !== 'cancel' && action !== 'retry') {
    return NextResponse.json({ success: false, error: 'الإجراء المطلوب يجب أن يكون cancel أو retry.' }, { status: 400 });
  }

  const operatorScope = await resolveSessionOperatorScope(auth.session);
  try {
    const job =
      action === 'cancel'
        ? voucherPrintJobManager.cancelJob(id, auth.userId, operatorScope)
        : voucherPrintJobManager.retryJob(id, auth.userId, operatorScope);
    return NextResponse.json({ success: true, job });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'FORBIDDEN') return NextResponse.json({ success: false, error: err.message }, { status: 403 });
    if (err.code === 'NOT_FOUND') return NextResponse.json({ success: false, error: err.message }, { status: 404 });
    return NextResponse.json({ success: false, error: 'تعذر تحديث حالة مهمة الطباعة.' }, { status: 500 });
  }
}
