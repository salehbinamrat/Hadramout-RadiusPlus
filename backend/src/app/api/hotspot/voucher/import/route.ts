import { NextResponse } from 'next/server';
import { requirePermission, checkPermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { voucherImportRateLimit } from '@/server/middleware/rate-limit';
import { ImportFormatError } from '@/server/services/radius/voucher-import';
import { readVoucherFile } from '@/server/services/radius/voucher-file';
import { importStock } from '@/server/services/radius/import-stock';
import { boundedImportBody } from '@/server/services/radius/import-request';
import { voucherTemplate } from '@/server/services/radius/voucher-template';

const headers = { 'Cache-Control': 'private, no-store' };
const failure = (error: string, status = 400) => NextResponse.json({ error }, { headers, status });

export async function GET() {
  const auth = await requirePermission('vouchers.view');
  if (!auth.authorized) return auth.response;
  return new NextResponse(await voucherTemplate(), { headers: {
    ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename="Hadramout-vouchers.xlsx"',
  } });
}

export async function POST(request: Request) {
  const auth = await requirePermission('vouchers.generate');
  if (!auth.authorized) return auth.response;
  for (const permission of ['vouchers.view', 'hotspot.view']) {
    if (!(await checkPermission(auth.userId, permission)).authorized) return failure('ليست لديك صلاحية عرض الباقات والكروت.', 403);
  }
  if (await voucherImportRateLimit(auth.userId)) return failure('طلبات كثيرة. انتظر دقيقة ثم أعد المحاولة.', 429);
  try {
    const body = await boundedImportBody(request);
    let form: FormData;
    if (body.headers.get('content-type')?.startsWith('application/json')) {
      const data = await body.json().catch(() => null);
      if (!data || typeof data !== 'object' || Array.isArray(data)) return failure('بيانات الطلب غير صالحة.');
      form = new FormData();
      for (const [key, value] of Object.entries(data)) {
        if (typeof value !== 'string') return failure('بيانات الطلب غير صالحة.');
        form.set(key, value);
      }
    } else {
      try { form = await body.formData(); } catch { return failure('تعذّرت قراءة بيانات الاستيراد.'); }
    }
    const file = form.get('file');
    const text = form.get('text');
    const profileId = form.get('profileId');
    const routerId = form.get('routerId');
    const action = form.get('action');
    const batchCode = form.get('batchCode') || (action === 'preview' ? 'IMPORT-' + crypto.randomUUID() : null);
    const snapshot = form.get('snapshot') ?? '';
    const fallback = form.get('voucherType') ?? 'same';
    if ((action !== 'preview' && action !== 'commit') || typeof batchCode !== 'string' ||
        typeof snapshot !== 'string' || typeof profileId !== 'string' || !profileId ||
        typeof routerId !== 'string' || !routerId || (fallback !== 'same' && fallback !== 'username_only'))
      return failure('اختر الباقة والراوتر ونمط الدخول ثم عاين الكروت.');
    const operatorScope = await resolveSessionOperatorScope(auth.session);
    if (operatorScope.isDenied || !canAccessRouter(operatorScope, routerId)) return failure('الشبكة غير مصرح بها.', 403);
    const lease = workloadGuard.acquire('voucher_bulk', routerId);
    if (!lease.acquired) return failure(lease.messageAr || 'أعد المحاولة بعد قليل.', 429);
    try {
      if ((file === null) === (text === null) || form.getAll('file').length > 1 || form.getAll('text').length > 1 ||
          typeof file === 'string' || (text !== null && typeof text !== 'string'))
        return failure('اختر ملفًا واحدًا أو الصق الكروت.');
      const source = await readVoucherFile(file?.name ?? 'paste.txt',
        file ? Buffer.from(await file.arrayBuffer()) : Buffer.from(text ?? ''), fallback);
      const result = await importStock(operatorScope, { profileId, routerId, action, batchCode, snapshot }, source);
      return NextResponse.json(result, { headers });
    } finally { lease.release?.(); }
  } catch (e) {
    if (e instanceof ImportFormatError) return failure(e.message);
    return failure('لم يتأكد الحفظ. أعد المحاولة بنفس الدفعة أو راجع قائمة الكروت.', 500);
  }
}
