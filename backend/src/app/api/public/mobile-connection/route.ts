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
    // Check schema availability without returning any accounts or counts.
    const roleCheck = role === 'customer' ? prisma.pppoeUser.findFirst({ select: { id: true } })
      : role === 'agent' ? prisma.agentLoginCredential.findFirst({ select: { agentId: true } })
      : role === 'technician' ? prisma.technician.findFirst({ select: { id: true } })
      : prisma.adminUser.findFirst({ select: { id: true } });
    const [company, otp] = await Promise.all([
      prisma.company.findFirst({ select: { name: true } }),
      role === 'customer' ? prisma.whatsapp_reminder_settings.findFirst({ select: { otpEnabled: true } }) : null,
      roleCheck,
    ]);
    // A distributor's second factor is checked only after password verification.
    const loginConfigured = otp?.otpEnabled !== true ||
      await prisma.whatsapp_providers.findFirst({ where: { isActive: true }, select: { id: true } }) !== null;
    return NextResponse.json({ success: true, product: MOBILE_PRODUCT, apiVersion: MOBILE_API_VERSION,
      serverVersion: getAppVersion(), role, companyName: company?.name || 'حضرموت راديوس', databaseReady: true,
      loginConfigured, loginVerified: false }, { headers });
  } catch { return NextResponse.json({ success: false, code: 'SERVICE_UNAVAILABLE' }, { status: 503, headers }); }
}
