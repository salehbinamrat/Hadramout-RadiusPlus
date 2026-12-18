import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { extractPortalToken } from '@/server/auth/portal-cookie';

/** Voucher status is disabled until voucher-specific authenticated ownership is implemented. */
export async function GET(request: NextRequest) {
  try {
    const token = extractPortalToken('customer', request.headers);
    if (!token) {
      return NextResponse.json({ success: false, error: 'يرجى تسجيل الدخول' }, { status: 401 });
    }
    const session = await prisma.customerSession.findFirst({
      where: { token, verified: true, expiresAt: { gt: new Date() } },
      select: { userId: true },
    });
    if (!session) {
      return NextResponse.json({ success: false, error: 'جلسة غير صالحة' }, { status: 401 });
    }
    // customerSession.userId is a PPPoE identity, not a proof of voucher ownership.
    // No authenticated voucher-to-session binding exists in this schema.
    // Do not expose arbitrary voucher codes, even to authenticated PPPoE users.
    return NextResponse.json({ success: false, error: 'عرض الكرت يتطلب جلسة مصادقة خاصة بالكرت' }, { status: 403 });
  } catch (error) {
    console.error('[CUSTOMER_VOUCHER_STATUS] Error:', error);
    return NextResponse.json(
      { success: false, error: 'تعذر جلب بيانات الكرت من الخادم المركزي' },
      { status: 500 },
    );
  }
}
