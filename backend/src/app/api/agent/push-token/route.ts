import { NextRequest, NextResponse } from 'next/server';
import { AgentSessionChanged } from '@/server/auth/agent-devices';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { registerAgentPushToken, removeAgentPushToken } from '@/server/services/fcm-push.service';

export const dynamic = 'force-dynamic';

async function handle(req: NextRequest, remove: boolean) {
  const auth = await requireAgentAuth(req);
  if (!auth.authorized) return auth.response;
  try {
    // Only old installed clients use a query parameter. An empty or malformed
    // body must never turn a single-device request into a bulk removal.
    const data = remove && !req.body
      ? { token: new URL(req.url).searchParams.get('token') }
      : await req.json().catch(() => null);
    const token = typeof data?.token === 'string' ? data.token.trim() : '';
    const platform = data?.platform ?? 'android';
    if (!token || token.length > 500 || /\s/.test(token) ||
        typeof platform !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(platform)) {
      return NextResponse.json({ success: false, error: 'راجع بيانات الجهاز.' }, { status: 400 });
    }
    if (remove) {
      const removed = await removeAgentPushToken(auth.agentId, auth.sessionVersion, token);
      return NextResponse.json({ success: true, removed });
    }
    await registerAgentPushToken(auth.agentId, auth.sessionVersion, token, platform);
    return NextResponse.json({ success: true });
  } catch (error) {
    const status = error instanceof AgentSessionChanged ? 401 : 500;
    return NextResponse.json({ success: false, error: 'تعذر تحديث اشتراك الجهاز.' }, { status });
  }
}

export async function POST(request: NextRequest) {
  return handle(request, false);
}

export async function DELETE(request: NextRequest) {
  return handle(request, true);
}
