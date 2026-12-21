import { agentPushEndpoint, agentPushKeys } from '@/server/auth/agent-push-policy';
import { AgentSessionChanged } from '@/server/auth/agent-devices';
import { NextResponse } from 'next/server';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { upsertAgentPushSubscription } from '@/server/services/push-notification.service';

export async function POST(request: Request) {
  try {
    const auth = await requireAgentAuth(request);
    if (!auth.authorized) return auth.response;
    const { agentId } = auth;

    const body = await request.json().catch(() => null);
    const subscription = body?.subscription;

    const expires = subscription?.expirationTime;
    if (!agentPushEndpoint(subscription?.endpoint) || !agentPushKeys(subscription?.keys) ||
        (expires != null && (!Number.isSafeInteger(expires) || expires < Date.now() || expires > 8640000000000000))) {
      return NextResponse.json({ success: false, error: 'اشتراك الإشعارات غير صالح أو غير مدعوم.' }, { status: 400 });
    }

    const saved = await upsertAgentPushSubscription(agentId, auth.sessionVersion, subscription, request.headers.get('user-agent'));

    return NextResponse.json({ success: true, subscriptionId: saved.id });
  } catch (error) {
    const status = error instanceof AgentSessionChanged ? 401 : 500;
    return NextResponse.json({ success: false, error: 'تعذر تحديث اشتراك الإشعارات.' }, { status });
  }
}
