import { randomBytes } from 'node:crypto';
import { agentLoginChannel } from '@/server/auth/agent-portal';
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { z, parseBody } from '@/lib/parse-body';
import { beginMobileOtp } from '@/server/auth/mobile-otp';
import { agentPassword, checkAgentPassword, finishAgentLogin } from '@/server/auth/agent-login';

const loginSchema = z.object({ phone: z.string().min(8).max(25), password: agentPassword });
export async function POST(request: NextRequest) {
  const channel = agentLoginChannel(request);
  if (!channel) return NextResponse.json({ error: 'حدّث بوابة الموزعين وحاول مجددًا.' }, { status: 403 });
  if (await rateLimit(request, RateLimitPresets.strict)) {
    return NextResponse.json({ error: 'طلبات كثيرة. حاول لاحقًا.' }, { status: 429 });
  }
  try {
    const { data, error } = await parseBody(request, loginSchema);
    if (error) return error;
    const agent = await checkAgentPassword(data.phone, data.password);
    if (!agent) return NextResponse.json({ error: 'بيانات الدخول غير صحيحة أو الحساب غير متاح.' }, { status: 401 });
    if (!agent.requireOtp) return await finishAgentLogin(agent.id, agent.sessionVersion, false, channel);
    const challengeId = randomBytes(32).toString('hex');
    const result = await beginMobileOtp('agent', data.phone, { ...agent, challengeId });
    if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ success: true, requireOTP: true, phone: result.phone, expiresIn: result.expiresIn, challengeId },
      { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'تعذر تسجيل الدخول.' }, { status: 500 });
  }
}
