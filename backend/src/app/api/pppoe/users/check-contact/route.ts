import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { yemenPhoneVariants } from '@/lib/yemen-phone';

// فحص مطابقات النموذج فقط. لا تُحمّل قائمة الحسابات أو حالة الاتصال.
export async function POST(request: NextRequest) {
  const auth = await requirePermission('customers.view');
  if (!auth.authorized) return auth.response;
  const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(auth.session));
  if (!scope.allowed) return NextResponse.json({ error: 'خارج نطاق الصلاحية' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const phone = yemenPhoneVariants(body?.phone);
  const identity = typeof body?.idCardNumber === 'string' ? body.idCardNumber.trim() : '';
  if ((!phone.length && !identity) || (identity && !/^[0-9]{1,20}$/.test(identity))) {
    return NextResponse.json({ error: 'بيانات التحقق غير صالحة' }, { status: 400 });
  }
  try {
    const match = (field: { phone: { in: string[] } } | { idCardNumber: string }) =>
      prisma.pppoeUser.findFirst({
        where: { AND: [scope.where, field] }, select: { id: true },
      });
    const [mobileMatch, identityMatch] = await Promise.all([
      phone.length ? match({ phone: { in: phone } }) : null,
      identity ? match({ idCardNumber: identity }) : null,
    ]);
    return NextResponse.json({ phone: Boolean(mobileMatch), identity: Boolean(identityMatch) },
      { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'تعذّر فحص البيانات المكررة' }, { status: 500 });
  }
}
