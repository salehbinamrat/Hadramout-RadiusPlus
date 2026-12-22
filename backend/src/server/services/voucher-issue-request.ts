import { prisma } from '@/server/db/client';
import { quoteAssignment } from './voucher-transfer';
import type { Session } from 'next-auth';
import { NextResponse } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { ok, created, badRequest, notFound, serverError, conflict } from '@/lib/api-response';
import { generateVouchers } from './hotspot.service';

export async function issueVoucherRequest(request: Request, session: Session, requireParts: boolean) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        typeof body.profileId !== 'string' ||
        ['batchCode', 'prefix', 'codeType', 'routerId', 'agentId'].some(key => body[key] != null && typeof body[key] !== 'string')) {
      return badRequest('بيانات إصدار الكروت غير صالحة.');
    }
    if (requireParts && (!body.batchCode || !body.totalQuantity || !body.part)) {
      return badRequest('أرسل رقم الدفعة ورقم الجزء وإجمالي الكمية.');
    }
    if (!body.quantity || !body.profileId) {
      return badRequest('الكمية والباقة مطلوبتان');
    }
    if (body.quantity > 25000) {
      return badRequest('الحد الأقصى 25,000 كرت في الطلب الواحد');
    }

    const operatorScope = await resolveSessionOperatorScope(session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية إنشاء كروت.' }, { status: 403 });
    }
    if (body.extraRouterIds !== undefined && (!Array.isArray(body.extraRouterIds) ||
        body.extraRouterIds.length>32 || body.extraRouterIds.some((id:unknown)=>typeof id!=='string'||!id||id.length>191)))
      return badRequest('نطاق استخدام الكروت غير صالح.');
    if (body.extraRouterIds?.length && (!operatorScope.isGlobal || operatorScope.role!=='SUPER_ADMIN' || !body.routerId || body.agentId))
      return NextResponse.json({error:'توسيع النطاق متاح للمدير العام للكروت غير المخصصة لموزع.'},{status:403});
    if (body.allRadius === true && (body.routerId || !operatorScope.isGlobal))
      return badRequest('لا يمكن الجمع بين نطاق عام وشبكة محددة أو مقيدة.');
    if (operatorScope.isGlobal && !body.routerId && body.allRadius!==true)
      return badRequest('حدّد الراوتر أو اختر جميع شبكات RADIUS صراحة.');
    if (!operatorScope.isGlobal) {
      const targetRouterId = body.routerId
        ? String(body.routerId)
        : (operatorScope.allowedRouterIds?.length === 1 ? operatorScope.allowedRouterIds[0] : null);
      if (!targetRouterId || !canAccessRouter(operatorScope, targetRouterId)) {
        return NextResponse.json({ success: false, error: 'يجب تحديد شبكة مصرح بها لإنشاء الكروت.' }, { status: 403 });
      }
      body.routerId = targetRouterId;
    }
    if (body.agentId || body.previewAssignment) {
      // Both issuance routes already authenticate vouchers.generate. Check the
      // second grant against the active operator, without opening a second session.
      if (operatorScope.role !== 'SUPER_ADMIN') {
        const { hasPermission } = await import('@/server/auth/permissions');
        if (!await hasPermission(operatorScope.userId, 'hotspot.manage'))
          return NextResponse.json({ error: 'ليست لديك صلاحية تخصيص الكروت.' }, {status:403});
      }
      if (!body.agentId || !body.routerId ||
          !body.batchCode || body.batchCode.length > 191 || body.part !== 1 || body.quantity !== body.totalQuantity ||
          !Number.isInteger(body.quantity) || body.quantity > 500 || body.quantity < 1)
        return badRequest('حدّد شبكة الموزع والباقة وكمية لا تتجاوز 500 كرت.');
      if (body.previewAssignment === true)
        return ok(await quoteAssignment(prisma, body, session.user.id));
      if (body.previewAssignment || typeof body.assignmentSnapshot !== 'string' || !/^[0-9a-f]{64}$/.test(body.assignmentSnapshot))
        return badRequest('راجع قيمة التخصيص قبل التأكيد.');
    }
    const tenantKey = body.routerId || session.user.id;
    const lease = workloadGuard.acquire('voucher_bulk', tenantKey);
    if (!lease.acquired) {
      return NextResponse.json(
        { success: false, error: lease.messageAr },
        { status: 429, headers: { 'Retry-After': String(lease.retryAfterSeconds ?? 15) } },
      );
    }
    let result;
    try {
      result = await generateVouchers(body, session);
    } finally {
      lease.release?.();
    }
    // Older clients used the same batch label for each chunk, without part
    // numbers, and would blindly add the replayed count to the progress bar.
    if (result.replayed && body.part === undefined) {
      return conflict('رقم الدفعة محفوظ مسبقًا. راجع الكروت الصادرة وحدّث الواجهة قبل طلب أجزاء أخرى.');
    }
    return (result.replayed ? ok : created)({
      success: true,
      ...result,
      message: result.replayed ? 'هذا الجزء محفوظ مسبقًا. لم يتكرر إصدار الكروت.' :
        `تم إنشاء ${result.count} كرت ومزامنتها مع RADIUS`,
    });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'VALIDATION') return badRequest(err.message!);
    if (err.code === 'CONFLICT') return conflict(err.message!);
    if (err.code === 'NOT_FOUND') return notFound(err.message);
    console.error('Generate vouchers error:', error);
    return serverError();
  }
}
