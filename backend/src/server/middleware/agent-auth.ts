import 'server-only'
import { agentRequestToken } from '@/server/auth/agent-portal';
import type { AgentOperation } from '@/server/middleware/rate-limit';
import { NextResponse } from 'next/server';
import { verifyAgentToken } from '@/server/auth/agent-jwt';

type AgentAuthorizedResult = {
  authorized: true;
  agentId: string;
  phone: string;
  sessionVersion: number;
  binding?: string;
  response?: never;
};

type AgentUnauthorizedResult = {
  authorized: false;
  response: NextResponse;
  agentId?: never;
  phone?: never;
};

export type AgentAuthResult = AgentAuthorizedResult | AgentUnauthorizedResult;

/**
 * Verify one explicit agent channel and its live account.
 * Usage:
 *   const auth = await requireAgentAuth(request);
 *   if (!auth.authorized) return auth.response;
 *   const { agentId } = auth;
 */
export async function requireAgentAuth(request: Request, operation?: AgentOperation): Promise<AgentAuthResult> {
  const source = agentRequestToken(request);
  let payload;
  try {
    payload = source && await verifyAgentToken(source.token, source.web);
  } catch {
    return {
      authorized: false,
      response: NextResponse.json({ error: 'تعذر التحقق من الجلسة. أعد المحاولة.' }, {
        status: 503, headers: { 'Cache-Control': 'private, no-store' },
      }),
    };
  }
  if (!payload || (source?.binding && source.binding !== payload.binding)) {
    return {
      authorized: false,
      response: NextResponse.json({ error: 'انتهت الجلسة. سجّل الدخول مجددًا.' }, {
        status: 401, headers: { 'Cache-Control': 'private, no-store' },
      }),
    };
  }

  if (operation) {
    const { agentRateLimit } = await import('@/server/middleware/rate-limit');
    if (await agentRateLimit(payload.agentId, operation)) {
      return {
        authorized: false,
        response: NextResponse.json({ error: 'طلبات كثيرة. انتظر دقيقة ثم أعد نفس الطلب.' }, {
          status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'private, no-store' },
        }),
      };
    }
  }
  return { authorized: true, ...payload };
}
