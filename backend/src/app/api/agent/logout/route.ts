import { NextRequest, NextResponse } from 'next/server';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { revokeAgentSession } from '@/server/auth/agent-jwt';
import { buildPortalClearCookieHeader } from '@/server/auth/portal-cookie';

// POST /api/agent/logout — revoke agent session and clear HttpOnly session cookie
export async function POST(request: NextRequest) {
  const auth = await requireAgentAuth(request);
  if (!auth.authorized) return auth.response;

  try {
    const revoked = await revokeAgentSession(auth.agentId, auth.sessionVersion);
    const res = NextResponse.json({ success: true, message: 'تم إنهاء الجلسة بنجاح' });
    res.headers.set('Cache-Control', 'private, no-store');
    if (revoked && auth.binding) res.headers.append('Set-Cookie', buildPortalClearCookieHeader('agent', true));
    return res;
  } catch {
    console.error('[agent/logout] Session revocation unavailable');
    return NextResponse.json({ error: 'تعذر إنهاء الجلسة' }, { status: 500 });
  }
}
