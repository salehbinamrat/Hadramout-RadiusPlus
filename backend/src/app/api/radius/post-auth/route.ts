import { NextRequest, NextResponse } from "next/server";
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { loginPolicy } from '@/server/services/radius/login-policy';
import { activateVoucher } from '@/server/services/radius/voucher-activation';

export async function POST(request: NextRequest) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  try {
    const { username, reply, nasIp } = await request.json();
    if (reply !== 'Access-Accept') return new NextResponse(null, { status: 204 });
    if (typeof username !== 'string' || !username.trim()) return new NextResponse(null, { status: 400 });
    const code = username.trim();
    // Re-read the live assignment and subscription after credential validation.
    // A missing voucher alone does not prove an active subscriber still exists.
    const login = await loginPolicy(prisma, code, typeof nasIp === 'string' ? nasIp.trim() : undefined);
    if (login.kind === 'deny') return NextResponse.json({ 'control:Auth-Type': 'Reject' });
    if (login.kind === 'subscriber') return new NextResponse(null, { status: 204 });
    const now = new Date();
    const result = await activateVoucher(prisma, code, now, now, login.voucher);
    if (result === 'expired' || result === 'changed') {
      return NextResponse.json({
        'control:Auth-Type': 'Reject',
        'reply:Reply-Message': result === 'expired' ? 'انتهت صلاحية الكرت' : 'تغيّرت بيانات الكرت. أعد المحاولة.',
      });
    }
    return new NextResponse(null, { status: 204 });
  } catch {
    console.error('[RADIUS] تعذر تثبيت أول استخدام للكرت');
    return new NextResponse(null, { status: 503 });
  }
}
