import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { setCurrentTimezone } from '@/lib/timezone';

// The API sets the business timezone only. UTC storage, OS and database
// service configuration are deployment concerns, never runtime shell commands.
export async function POST(req:NextRequest) {
  const auth = await requirePermission('settings.edit');
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(()=>null);
  if (body?.timezone !== 'Asia/Aden') {
    return NextResponse.json({error:'التوقيت المعتمد هو توقيت عدن.'},{status:400});
  }
  try {
    const company = await prisma.company.findFirst({select:{id:true}});
    if (!company) return NextResponse.json({error:'احفظ بيانات الشبكة أولًا.'},{status:409});
    await prisma.company.update({where:{id:company.id},data:{timezone:'Asia/Aden'}});
    setCurrentTimezone('Asia/Aden');
    return NextResponse.json({success:true,timezone:'Asia/Aden',message:'تم اعتماد توقيت عدن.'});
  } catch {
    return NextResponse.json({error:'تعذر حفظ التوقيت.'},{status:500});
  }
}
