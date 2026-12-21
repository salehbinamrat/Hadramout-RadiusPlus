import { agentLoginChannel } from '@/server/auth/agent-portal';
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { z, parseBody } from '@/lib/parse-body';
import { consumeMobileOtp } from '@/server/auth/mobile-otp';
import { finishAgentLogin } from '@/server/auth/agent-login';

const verifySchema = z.object({
  phone: z.string().min(8).max(25), otpCode: z.string().regex(/^\d{6}$/), challengeId: z.string().regex(/^[a-f0-9]{64}$/),
});
export async function POST(request: NextRequest) {
  const channel = agentLoginChannel(request);
  if (!channel) return NextResponse.json({ error: 'حدّث بوابة الموزعين وحاول مجددًا.' }, { status: 403 });
  if (await rateLimit(request, RateLimitPresets.auth)) {
    return NextResponse.json({ error: 'طلبات كثيرة. حاول لاحقًا.' }, { status: 429 });
  }
  try {
    const { data, error } = await parseBody(request, verifySchema);
    if (error) return error;
    const result = await consumeMobileOtp('agent', data.phone, data.otpCode, data.challengeId);
    if (!result || !('sessionVersion' in result.account)) {
      return NextResponse.json({ error: 'رمز التحقق غير صالح أو منتهي.' }, { status: 401 });
    }
    return await finishAgentLogin(result.account.id, result.account.sessionVersion, true, channel);
  } catch {
    return NextResponse.json({ error: 'تعذر التحقق.' }, { status: 500 });
  }
}
