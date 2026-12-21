import { AgentSessionChanged } from '@/server/auth/agent-devices';
import { NextResponse } from 'next/server';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { removeAgentPushSubscription } from '@/server/services/push-notification.service';

export async function POST(request: Request) {
  try {
    const auth = await requireAgentAuth(request);
    if (!auth.authorized) return auth.response;
    const { agentId } = auth;

    const body = await request.json().catch(() => ({}));
    const endpointUrl = body?.endpoint ?? body?.subscription?.endpoint;
    if (typeof endpointUrl !== 'string' || !endpointUrl.trim()) {
      return NextResponse.json({ error: 'حدّد اشتراك هذا الجهاز.' }, { status: 400 });
    }
    const deleted = await removeAgentPushSubscription(agentId, auth.sessionVersion, endpointUrl.trim());

    return NextResponse.json({ success: true, deleted });
  } catch (error) {
    const status = error instanceof AgentSessionChanged ? 401 : 500;
    return NextResponse.json({ success: false, error: 'تعذر تحديث اشتراك الإشعارات.' }, { status });
  }
}
