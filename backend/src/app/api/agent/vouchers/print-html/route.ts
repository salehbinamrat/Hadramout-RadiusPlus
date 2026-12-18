import { NextRequest, NextResponse } from 'next/server';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { printVoucherHtml } from '@/server/services/voucher-print.service';

export async function POST(request: NextRequest) {
  const auth = await requireAgentAuth(request);
  if (!auth.authorized) return auth.response;
  if (!auth.agentId) return NextResponse.json({ error: 'غير مصرح' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'طلب غير صالح' }, { status: 400 });
  return printVoucherHtml(body, auth.agentId);
}
