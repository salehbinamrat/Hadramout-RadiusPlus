import { NextRequest,NextResponse } from 'next/server';
import { rateLimit,RateLimitPresets } from '@/server/middleware/rate-limit';
import { z,parseBody } from '@/lib/parse-body';
import { consumeMobileOtp } from '@/server/auth/mobile-otp';
import { buildPortalSetCookieHeader } from '@/server/auth/portal-cookie';
const verifyOtpSchema=z.object({phone:z.string().min(8).max(25),otpCode:z.string().regex(/^\d{6}$/)});
export async function POST(request:NextRequest){
  const limited=await rateLimit(request,RateLimitPresets.auth);if(limited)return NextResponse.json({success:false,error:'طلبات كثيرة. حاول لاحقًا.'},{status:429});
  try{const {data,error}=await parseBody(request,verifyOtpSchema);if(error)return error;
    const result=await consumeMobileOtp('customer',data.phone,data.otpCode);
    if(!result?.token)return NextResponse.json({success:false,error:'رمز التحقق غير صالح أو منتهي.'},{status:401});
    const res=NextResponse.json({success:true,token:result.token,expiresAt:result.expiresAt,user:result.account});
    res.headers.append('Set-Cookie',buildPortalSetCookieHeader('customer',result.token));return res;
  }catch{return NextResponse.json({success:false,error:'تعذر التحقق.'},{status:500});}
}
