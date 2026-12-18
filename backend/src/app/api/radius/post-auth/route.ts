import { NextRequest, NextResponse } from "next/server";
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { assignedNasAllowed } from '@/server/services/radius/access-policy';
import { activateVoucher } from '@/server/services/radius/voucher-activation';

export async function POST(request: NextRequest) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  try {
    const { username, reply, nasIp } = await request.json();
    if (reply !== 'Access-Accept') return new NextResponse(null, { status: 204 });
    if (typeof username !== 'string' || !username.trim()) return new NextResponse(null, { status: 400 });
    const code=username.trim();
    const voucher=await prisma.hotspotVoucher.findUnique({where:{code},select:{id:true,routerId:true}});
    if(!voucher)return new NextResponse(null,{status:204});
    if(typeof nasIp!=='string'||!await assignedNasAllowed(prisma,voucher.routerId,nasIp.trim()))
      return NextResponse.json({'control:Auth-Type':'Reject'});
    const now=new Date();
    const result = await activateVoucher(prisma, code, now, now, voucher);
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
