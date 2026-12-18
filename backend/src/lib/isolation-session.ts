// Never derive an account from URL username, IP address, or an unverified OTP challenge.
export async function verifiedIsolationOwner(
  token: string | null,
  findSession: (token: string, now: Date) => Promise<{ userId: string; verified: boolean; expiresAt: Date | null } | null>,
  now = new Date(),
): Promise<string | null> {
  if (!token) return null;
  const session = await findSession(token, now);
  if (!session?.verified || !session.expiresAt || session.expiresAt <= now || !session.userId || session.userId.startsWith('otp:')) return null;
  return session.userId;
}
