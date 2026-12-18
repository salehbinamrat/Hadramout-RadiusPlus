import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
// Kept as a compatibility endpoint, but never grants a session on an identifier alone.
export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, RateLimitPresets.auth); if (limited) return NextResponse.json({success:false,error:'طلبات كثيرة. حاول لاحقًا.'},{status:429});
  return NextResponse.json({success:false,error:'الدخول دون إثبات الهوية غير مسموح. استخدم كلمة المرور أو رمز التحقق.'},{status:403});
}
