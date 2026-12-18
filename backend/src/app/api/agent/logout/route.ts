import { NextRequest, NextResponse } from 'next/server';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { revokeAgentSession } from '@/server/auth/agent-jwt';
import { buildPortalClearCookieHeader } from '@/server/auth/portal-cookie';

// POST /api/agent/logout — revoke agent session and clear HttpOnly session cookie
export async function POST(request: NextRequest) {
  const auth = await requireAgentAuth(request);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'غير مصرح' }, { status: 401 });
  }

  try {
    await revokeAgentSession(auth.agentId);
    const res = NextResponse.json({ success: true, message: 'تم إنهاء الجلسة بنجاح' });
    res.headers.append('Set-Cookie', buildPortalClearCookieHeader('agent'));
    return res;
  } catch (error) {
    console.error('[agent/logout] error:', error);
    return NextResponse.json({ error: 'تعذر إنهاء الجلسة' }, { status: 500 });
  }
}
