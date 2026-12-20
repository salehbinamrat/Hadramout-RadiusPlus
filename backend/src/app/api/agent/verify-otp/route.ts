import { distributionAccess, parentSelection, tree } from '@/server/auth/agent-distribution';
import { NextRequest,NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { rateLimit,RateLimitPresets } from '@/server/middleware/rate-limit';
import { signAgentToken } from '@/server/auth/agent-jwt';
import { buildPortalSetCookieHeader } from '@/server/auth/portal-cookie';
import { z,parseBody } from '@/lib/parse-body';
import { consumeMobileOtp } from '@/server/auth/mobile-otp';
const verifySchema=z.object({phone:z.string().min(8).max(25),otpCode:z.string().regex(/^\d{6}$/)});
export async function POST(request:NextRequest){
  const limited=await rateLimit(request,RateLimitPresets.auth);if(limited)return NextResponse.json({success:false,error:'طلبات كثيرة. حاول لاحقًا.'},{status:429});
  try{const {data,error}=await parseBody(request,verifySchema);if(error)return error;
    const result=await consumeMobileOtp('agent',data.phone,data.otpCode);
    if(!result || !('sessionVersion' in result.account))return NextResponse.json({error:'رمز التحقق غير صالح أو منتهي.'},{status:401});
    const agent=result.account;
    const current = await prisma.agent.findUnique({where:{id:agent.id},select:{...parentSelection,...tree,sessionVersion:true}});
    if (!current || current.sessionVersion !== agent.sessionVersion || !distributionAccess(current).active) {
      return NextResponse.json({error:'الحساب غير متاح.'},{status:403});
    }
    await prisma.agent.update({where:{id:agent.id,sessionVersion:agent.sessionVersion},data:{lastLogin:new Date()}});
    const token=await signAgentToken(agent.id,agent.phone,agent.sessionVersion);
    const res=NextResponse.json({success:true,token,expiresIn:'7d',agent:{id:agent.id,name:agent.name,phone:agent.phone,email:agent.email}});
    res.headers.append('Set-Cookie',buildPortalSetCookieHeader('agent',token));return res;
  }catch{return NextResponse.json({error:'تعذر التحقق.'},{status:500});}
}
