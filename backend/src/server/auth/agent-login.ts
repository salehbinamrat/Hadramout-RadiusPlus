import 'server-only';
import bcrypt from 'bcryptjs';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/server/db/client';
import { distributionAccess, parentSelection, tree } from './agent-distribution';
import { signAgentToken } from './agent-jwt';
import { buildPortalSetCookieHeader } from './portal-cookie';
import { findOtpAccount } from './mobile-otp';

// bcrypt truncates at 72 bytes, including when the password contains Arabic.
export const agentPassword = z.string().min(12).max(72)
  .refine(value => value.trim().length >= 12 && Buffer.byteLength(value, 'utf8') <= 72);
export const loginSettings = z.object({
  password: agentPassword.optional(),
  requireOtp: z.boolean().optional(),
});
export const hashAgentPassword = (password: string) => bcrypt.hash(password, 12);

export async function checkAgentPassword(input: string, password: string) {
  const found = await findOtpAccount('agent', input);
  const account = found && 'sessionVersion' in found.account ? found.account : null;
  const current = account && await prisma.agent.findUnique({
    where: { id: account.id },
    select: { ...parentSelection, ...tree, sessionVersion: true,
      credential: { select: { passwordHash: true, requireOtp: true } } },
  });
  const credential = current?.credential;
  if (!credential) {
    // Keep the expensive work on the missing-account path too.
    await hashAgentPassword(password);
    return null;
  }
  const matches = await bcrypt.compare(password, credential.passwordHash);
  if (!matches || !current || !account || current.sessionVersion !== account.sessionVersion ||
      !distributionAccess(current).active) return null;
  return { id: account.id, sessionVersion: current.sessionVersion, requireOtp: credential.requireOtp };
}

// Issue the same scoped session for both paths. Re-check policy after async
// password verification / OTP consumption, including parent suspension.
export async function finishAgentLogin(id: string, sessionVersion: number, otpVerified: boolean, channel: 'native' | 'web') {
  const agent = await prisma.agent.findUnique({ where: { id }, select: {
    ...parentSelection, ...tree, phone: true, email: true, sessionVersion: true,
    credential: { select: { requireOtp: true } },
  } });
  if (!agent || agent.sessionVersion !== sessionVersion || agent.credential?.requireOtp !== otpVerified ||
      !distributionAccess(agent).active) {
    return NextResponse.json({ error: 'الحساب غير متاح. أعد تسجيل الدخول.' }, { status: 403 });
  }
  const updated = await prisma.agent.updateMany({ where: { id, sessionVersion, isActive: true }, data: { lastLogin: new Date() } });
  if (updated.count !== 1) return NextResponse.json({ error: 'أعد تسجيل الدخول.' }, { status: 403 });
  const web = channel === 'web';
  const token = await signAgentToken(id, agent.phone, sessionVersion, web);
  const res = NextResponse.json({ success: true, requireOTP: false, ...(web ? {} : { token }), expiresIn: '7d',
    agent: { id, name: agent.name, phone: agent.phone, email: agent.email } }, { headers: { 'Cache-Control': 'no-store' } });
  if (web) res.headers.append('Set-Cookie', buildPortalSetCookieHeader('agent', token, { isProduction: true }));
  return res;
}
