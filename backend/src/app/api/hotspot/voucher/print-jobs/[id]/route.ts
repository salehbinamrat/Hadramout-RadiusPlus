import { NextRequest, NextResponse } from 'next/server';
import { verifyPrintPart } from '@/server/services/voucher-print-stock';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { sanitizeCsvCell } from '@/server/auth/tenant-scope';
import { printVoucherHtml } from '@/server/services/voucher-print.service';
import { voucherPrintJobManager } from '@/server/services/voucher-print-job.service';
import { workloadGuard } from '@/server/runtime/workload-guard';

export const dynamic = 'force-dynamic';

function csvRows(rows: Awaited<ReturnType<typeof verifyPrintPart>>) {
  return rows.map(v => [v.code, v.password || '', v.voucherType || 'same', v.batchCode || '',
    v.profile.name, v.status, v.snapshotSellingPrice?.toString() ?? '']
    .map(cell => sanitizeCsvCell(cell)).join(',') + '\n').join('');
}
const csvHeader = '\uFEFFcode,password,voucherType,batchCode,profileName,status,sellingPrice\n';
function attachment(filename: string, csv: string) {
  return new NextResponse(csv, { headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}.csv"`,
    'Cache-Control': 'no-store',
  } });
}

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
    const unified = downloadParam === 'all-csv';
    if (!unified && chunkParam === null) {
      const job = voucherPrintJobManager.getJob(id, auth.userId, operatorScope);
      return NextResponse.json({ success: true, job }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const index = unified ? 0 : chunkParam && /^(0|[1-9]\d*)$/.test(chunkParam) ? Number(chunkParam) : NaN;
    const { job, chunk, codes } = voucherPrintJobManager.getChunkSlice(id, index, auth.userId, operatorScope);
    const expectedStatus = searchParams.get('expectedStatus');
    if (!unified && ((expectedStatus !== null && expectedStatus !== chunk.status) ||
        (job.format === 'html' && chunk.attemptId && searchParams.get('reprintOf') !== chunk.attemptId))) {
      return NextResponse.json({ success: false, error: 'تغيرت حالة الجزء. راجع النسخة السابقة قبل إعادة الطباعة.' }, { status: 409 });
    }

    const slot = workloadGuard.acquire('voucher_print', String(job.routerId || auth.userId));
    if (!slot.acquired) {
      return NextResponse.json({ success: false, error: slot.messageAr },
        { status: 429, headers: { 'Retry-After': String(slot.retryAfterSeconds ?? 3) } });
    }
    try {
      if (unified) {
        const snapshot = voucherPrintJobManager.getSnapshotCodes(id, auth.userId, operatorScope);
        const csv = [csvHeader];
        for (const part of job.chunks) {
          const slice = snapshot.codes.slice(part.startOffset, part.startOffset + part.count);
          csv.push(csvRows(await verifyPrintPart(operatorScope, id, job.routerId, part.index, slice)));
        }
        // Do not expose a partial export or count an auxiliary CSV as printed paper.
        if (!voucherPrintJobManager.markCsvPrepared(id)) throw Object.assign(new Error('انتهت المهمة.'), { code: 'NOT_FOUND' });
        return attachment(`vouchers-${id}-all-${job.totalVouchers}`, csv.join(''));
      }

      const check = () => verifyPrintPart(operatorScope, id, job.routerId, index, codes);
      const rows = await check();
      if (job.format === 'xlsx') {
        const { voucherWorkbook } = await import('@/server/services/voucher-workbook');
        const bytes = await voucherWorkbook(rows);
        await check();
        if (!voucherPrintJobManager.markChunkResult(id, index, { ok: true }, chunk)) {
          return NextResponse.json({ success: false, error: 'انتهت المهمة.' }, { status: 409 });
        }
        return new NextResponse(new Uint8Array(bytes), { headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="vouchers-' + id + '-part-' + (index + 1) + '.xlsx"',
          'Cache-Control': 'private, no-store',
        } });
      }
      if (job.format === 'csv') {
        const csv = csvHeader + csvRows(rows);
        if (!voucherPrintJobManager.markChunkResult(id, index, { ok: true }, chunk)) {
          return NextResponse.json({ success: false, error: 'انتهت المهمة.' }, { status: 409 });
        }
        return attachment(`vouchers-${id}-part-${index + 1}`, csv);
      }

      const res = await printVoucherHtml({
        codes, paper: job.paper, templateId: job.templateId || undefined,
      }, undefined, operatorScope, {
        routerId: job.routerId, jobId: id, part: index + 1, totalParts: job.totalChunks,
        designVersion:chunk.designVersion, startOffset: chunk.startOffset, copy: (chunk.copy ?? 0) + 1,
        ...(job.format === 'pdf' && { pdf: true }),
      });
      if (!res.ok) {
        voucherPrintJobManager.markChunkResult(id, index, { ok: false, error: `HTTP ${res.status}` }, chunk);
        return res;
      }
      // Rendering can take seconds, especially with a QR on every card.
      await check();
      const saved = voucherPrintJobManager.markChunkResult(id, index, { ok: true }, chunk, auth.userId);
      if (job.format === 'pdf' && saved) return res;
      const attempt = saved?.chunks[index]?.attemptId;
      if (!attempt) return NextResponse.json({ success: false, error: 'تعذر حفظ محاولة الطباعة.' }, { status: 409 });
      res.headers.set('X-Print-Attempt', attempt);
      res.headers.set('Access-Control-Expose-Headers', 'X-Print-Attempt');
      return res;
    } catch (error) {
      if (!unified && error instanceof Error && 'code' in error && error.code === 'CONFLICT') {
        voucherPrintJobManager.markChunkResult(id, index, { ok: false, error: 'MISSING_VOUCHERS_OR_CHANGED' }, chunk);
      }
      throw error;
    } finally {
      slot.release?.();
    }
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'FORBIDDEN') return NextResponse.json({ success: false, error: err.message }, { status: 403 });
    if (err.code === 'NOT_FOUND') return NextResponse.json({ success: false, error: err.message }, { status: 404 });
    if (err.code === 'VALIDATION') return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    if (err.code === 'CONFLICT') return NextResponse.json({ success: false, error: err.message }, { status: 409 });
    console.error('[PrintJobs GET chunk] failed');
    return NextResponse.json({ success: false, error: 'تعذر معالجة جزء الطباعة.' }, { status: 500 });
  }
}

/**
 * PATCH /api/hotspot/voucher/print-jobs/[id]
 * cancel/retry control the job. opened/confirm refer to one specific HTML preview.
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
  if (action !== 'cancel' && action !== 'retry' && action !== 'opened' && action !== 'confirm') {
    return NextResponse.json({ success: false, error: 'إجراء الطباعة غير صالح.' }, { status: 400 });
  }

  const operatorScope = await resolveSessionOperatorScope(auth.session);
  try {
    if (action === 'opened' || action === 'confirm') {
      const part = voucherPrintJobManager.getChunkSlice(id, body.chunkIndex, auth.userId, operatorScope);
      if (part.chunk.status !== 'confirmed' || part.chunk.attemptId !== body.attemptId) {
        await verifyPrintPart(operatorScope, id, part.job.routerId, body.chunkIndex, part.codes);
      }
      const job = voucherPrintJobManager.acknowledgePrint(
        id, auth.userId, operatorScope, body.chunkIndex, body.attemptId, action,
      );
      return NextResponse.json({ success: true, job });
    }
    const job =
      action === 'cancel'
        ? voucherPrintJobManager.cancelJob(id, auth.userId, operatorScope)
        : voucherPrintJobManager.retryJob(id, auth.userId, operatorScope);
    return NextResponse.json({ success: true, job });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'FORBIDDEN') return NextResponse.json({ success: false, error: err.message }, { status: 403 });
    if (err.code === 'NOT_FOUND') return NextResponse.json({ success: false, error: err.message }, { status: 404 });
    if (err.code === 'VALIDATION') return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    if (err.code === 'CONFLICT') return NextResponse.json({ success: false, error: err.message }, { status: 409 });
    return NextResponse.json({ success: false, error: 'تعذر تحديث حالة مهمة الطباعة.' }, { status: 500 });
  }
}
