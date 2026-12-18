import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { extractPortalToken, buildPortalClearCookieHeader } from '@/server/auth/portal-cookie';

/**
 * POST /api/customer/auth/logout
 * Server-side logout: invalidate the customer session token in the database
 * and clear the HttpOnly session cookie.
 */
export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, RateLimitPresets.moderate);
  if (limited) {
    return NextResponse.json({ success: false, error: 'طلبات كثيرة جداً. يرجى المحاولة لاحقاً.' }, { status: 429 });
  }
  try {
    const token = extractPortalToken('customer', request.headers);

    if (token) {
      await prisma.customerSession.deleteMany({
        where: { token },
      });
    }

    const res = NextResponse.json({ success: true, message: 'تم تسجيل الخروج بنجاح' });
    res.headers.append('Set-Cookie', buildPortalClearCookieHeader('customer'));
    return res;
  } catch (error) {
    console.error('Customer logout error:', error);
    const res = NextResponse.json({ success: true, message: 'تم تسجيل الخروج بنجاح' });
    res.headers.append('Set-Cookie', buildPortalClearCookieHeader('customer'));
    return res;
  }
}
