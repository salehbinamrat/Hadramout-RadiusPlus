import { yemenMobile, yemenPhoneVariants } from './yemen-phone.ts';
import { createHash, timingSafeEqual, randomInt, createHmac } from 'node:crypto';
export function verifySubscriberPassword(actual: string, supplied: string): boolean {
  if (!actual || !supplied || supplied.length > 256) return false;
  return timingSafeEqual(createHash('sha256').update(actual).digest(), createHash('sha256').update(supplied).digest());
}
export function registeredInternationalPhone(value: string): string | null {
  return yemenMobile(value, true);
}
export function phoneLookup(value: string): string[] {
  return yemenPhoneVariants(value);
}
export function otpOwner(role: 'agent'|'customer', id: string): string { return `otp:${role}:${id}`; }
export function createMobileOtp(): string { return randomInt(100000, 1000000).toString(); }
export function otpDigest(owner: string, phone: string, code: string): string {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('Missing OTP signing secret');
  return createHmac('sha256', secret).update(JSON.stringify([owner, phone, code])).digest('hex');
}
