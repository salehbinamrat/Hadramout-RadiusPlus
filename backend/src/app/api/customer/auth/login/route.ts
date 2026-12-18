import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { nanoid } from 'nanoid';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { z, parseBody } from '@/lib/parse-body';
import { buildPortalSetCookieHeader } from '@/server/auth/portal-cookie';
import { verifySubscriberPassword, phoneLookup, registeredInternationalPhone } from '@/lib/mobile-auth';
const loginSchema = z.object({ phone: z.string().max(20).optional(), identifier: z.string().max(100).optional(), password: z.string().max(256).optional() }).refine(d => d.phone || d.identifier);
const failure = () => NextResponse.json({ success: false, error: 'بيانات الدخول غير صحيحة أو لم تُهيأ وسيلة التحقق.' }, { status: 401 });
export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, RateLimitPresets.auth);
  if (limited) return NextResponse.json({success:false,error:'طلبات كثيرة. حاول لاحقًا.'},{status:429});
  try {
    const { data, error } = await parseBody(request, loginSchema); if (error) return error;
    const input = (data.identifier || data.phone || '').trim();
    if (!input) return failure();
    const select = { id: true, username: true, customerId: true, name: true, phone: true, email: true, status: true, expiredAt: true,
      profile: { select: { name: true, downloadSpeed: true, uploadSpeed: true } } } as const;
    const settings = await prisma.whatsapp_reminder_settings.findFirst({ select: { otpEnabled: true } });
    if (data.password) {
      // Do not bypass configured OTP. Local password login is allowed when OTP is intentionally off.
      if (settings?.otpEnabled === true) return NextResponse.json({ success:false, error:'التحقق عبر OTP مفعل. استخدم رقم الهاتف أو معرف المشترك.' }, {status:403});
      const account = await prisma.pppoeUser.findUnique({ where: { username: input }, select: { ...select, password: true } });
      if (!account || ['blocked','disabled','stop','stopped'].includes(account.status.toLowerCase()) || !verifySubscriberPassword(account.password, data.password)) return failure();
      const { password: _password, ...user } = account;
      const token = nanoid(64); const expiresAt = new Date(Date.now() + 7*86400000);
      await prisma.customerSession.create({ data: { userId:user.id, phone:user.phone, token, expiresAt, verified:true } });
      const res = NextResponse.json({ success:true, requireOTP:false, otpEnabled:false, user, token });
      res.headers.append('Set-Cookie', buildPortalSetCookieHeader('customer', token)); return res;
    }
    if (settings?.otpEnabled !== true) return NextResponse.json({ success:false, error:'الدخول بالرقم وحده غير مسموح. استخدم اسم المشترك وكلمة مروره.' }, {status:403});
    const accounts = await prisma.pppoeUser.findMany({ where: { OR:[{customerId: input},{phone:{in:phoneLookup(input)}}] }, select, take:2 });
    if (accounts.length !== 1 || ['blocked','disabled','stop','stopped'].includes(accounts[0].status.toLowerCase())) return failure();
    const phone = registeredInternationalPhone(accounts[0].phone);
    if (!phone) return NextResponse.json({ success:false,error:'اطلب من المسؤول تسجيل رقم الهاتف بصيغته الدولية.' }, {status:403});
    return NextResponse.json({success:true, otpEnabled:true, requireOTP:true,user:{phone}, token:null});
  } catch { return NextResponse.json({ success:false,error:'تعذر تسجيل الدخول.' },{status:500}); }
}
