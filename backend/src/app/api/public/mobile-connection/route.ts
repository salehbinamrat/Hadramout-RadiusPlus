import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { getAppVersion } from '@/server/app-version';
import { MOBILE_PRODUCT, MOBILE_API_VERSION, isMobileRole } from '@/lib/mobile-connection';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
export async function GET(request: NextRequest) {
  if (await rateLimit(request, RateLimitPresets.auth)) return NextResponse.json({ success: false, code: 'RATE_LIMITED' }, { status: 429, headers });
  const role = request.nextUrl.searchParams.get('role');
  if (!isMobileRole(role)) return NextResponse.json({ success: false, code: 'INVALID_ROLE' }, { status: 400, headers });
  try {
    const company = await prisma.company.findFirst({ select: { name: true } });
    // Verify the actual role's schema, without exposing account data or counts.
    if (role === 'customer') await prisma.pppoeUser.findFirst({ select: { id: true } });
    else if (role === 'agent') await prisma.agentLoginCredential.findFirst({ select: { agentId: true } });
    else if (role === 'technician') await prisma.technician.findFirst({ select: { id: true } });
    else await prisma.adminUser.findFirst({ select: { id: true } });
    // OTP delivery is not tested here. Configuration is distinct from runtime login.
    let loginConfigured = true;
    // The distributor's second factor is checked only after password verification.
    if (role === 'customer') {
      const otp = await prisma.whatsapp_reminder_settings.findFirst({ select: { otpEnabled: true } });
      const provider = await prisma.whatsapp_providers.findFirst({ where: { isActive: true }, select: { id: true } });
      loginConfigured = otp?.otpEnabled !== true || provider !== null;
    }
    return NextResponse.json({ success: true, product: MOBILE_PRODUCT, apiVersion: MOBILE_API_VERSION,
      serverVersion: getAppVersion(), role, companyName: company?.name || 'حضرموت راديوس', databaseReady: true,
      loginConfigured, loginVerified: false }, { headers });
  } catch { return NextResponse.json({ success: false, code: 'SERVICE_UNAVAILABLE' }, { status: 503, headers }); }
}
