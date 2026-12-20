import { finishAgentPrint } from '@/server/services/agent-print-attempt';
import { NextRequest, NextResponse } from 'next/server';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { directVoucherPrint } from '@/server/services/voucher-print-direct';

export async function POST(request: NextRequest) {
  const auth = await requireAgentAuth(request, 'print');
  if (!auth.authorized) return auth.response;
  if (!auth.agentId) return NextResponse.json({ error: 'غير مصرح' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'طلب غير صالح' }, { status: 400 });
  if (body.output === 'report-print') {
    if (typeof body.attemptId !== 'string' || !/^print_[0-9a-f-]{36}$/.test(body.attemptId) ||
        !['CONFIRMED', 'FAILED'].includes(body.status)) {
      return NextResponse.json({ error: 'نتيجة الطباعة غير صالحة' }, { status: 400 });
    }
    const saved = await finishAgentPrint(auth.agentId, body.attemptId, body.status);
    return NextResponse.json({ success: saved }, { status: saved ? 200 : 409 });
  }
  return directVoucherPrint(body, { agentId: auth.agentId });
}
