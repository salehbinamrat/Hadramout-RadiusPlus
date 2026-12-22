import { NextRequest, NextResponse } from "next/server";
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { loginPolicy } from '@/server/services/radius/login-policy';
import { activateVoucher } from '@/server/services/radius/voucher-activation';

export async function POST(request: NextRequest) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;
  try {
    const body = await request.json();
    const { reply, nasIp } = body;
    const traced=body.traceVersion==='1';
    const source=typeof nasIp==='string'?nasIp.trim():'';
    const audit=traced ? await import('@/server/services/radius/attempts') : null;
    if (audit && reply==='Access-Reject') await audit.noteDecision(prisma,source,body);
    const username=traced ? decodeURIComponent(body.username) : body.username;
    if (reply !== 'Access-Accept') return new NextResponse(null, { status: 204 });
    if (typeof username !== 'string' || !username.trim()) return new NextResponse(null, { status: 400 });
    const code = username.trim();
    // Re-read the live assignment and subscription after credential validation.
    // A missing voucher alone does not prove an active subscriber still exists.
    const evidence:{nasId?:string}={};
    const login = await loginPolicy(prisma, code, source,evidence);
    if (login.kind === 'deny') return NextResponse.json({
      'control:Auth-Type': 'Reject', ...(traced ? {'control:Tmp-String-7':'CHANGED'} : {}),
    });
    if (login.kind === 'subscriber') {
      if (audit && evidence.nasId) await audit.noteDecision(prisma,source,body,evidence.nasId);
      return new NextResponse(null, { status: 204 });
    }
    const record = audit && evidence.nasId ? audit.attempt(evidence.nasId,source,body.declared,body.started) : null;
    if (audit && record) {
      const admission=await audit.reserveAdmission(prisma,record,login.voucher,code);
      if(admission!=='OK') return NextResponse.json({'control:Auth-Type':'Reject','control:Tmp-String-7':admission});
    }
    const now = new Date();
    const result = await activateVoucher(prisma, code, now, now, login.voucher);
    const failed=result==='expired'||result==='changed'||result==='other';
    if (record) {
      if (failed) await prisma.$executeRaw`DELETE FROM radius_attempts WHERE id=${record.id} AND outcome='PENDING'`;
      else {
        await prisma.$executeRaw`UPDATE radius_attempts SET outcome='ACCEPT' WHERE id=${record.id} AND outcome='PENDING'`;
        if (body.classFree==='yes') return NextResponse.json({'reply:Class':'0x4852'+record.id});
      }
    }
    if (failed) {
      return NextResponse.json({
        'control:Auth-Type': 'Reject',
        'control:Tmp-String-7':result==='expired'?'CALENDAR_EXPIRED':'CHANGED',
        'reply:Reply-Message': result === 'expired' ? 'انتهت صلاحية الكرت' : 'تغيّرت بيانات الكرت. أعد المحاولة.',
      });
    }
    return new NextResponse(null, { status: 204 });
  } catch {
    console.error('[RADIUS] تعذر تثبيت أول استخدام للكرت');
    return new NextResponse(null, { status: 503 });
  }
}
