import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { z, parseBody } from '@/lib/parse-body';
import { beginMobileOtp } from '@/server/auth/mobile-otp';
const sendOtpSchema=z.object({phone:z.string().min(8).max(25)});
export async function POST(request:NextRequest){
  const limited=await rateLimit(request,RateLimitPresets.auth);if(limited)return NextResponse.json({success:false,error:'طلبات كثيرة. حاول لاحقًا.'},{status:429});
  try{const {data,error}=await parseBody(request,sendOtpSchema);if(error)return error;
    const result=await beginMobileOtp('customer',data.phone);
    return result.status===200?NextResponse.json({success:true,expiresIn:result.expiresIn}):NextResponse.json({success:false,error:result.error},{status:result.status});
  }catch{return NextResponse.json({success:false,error:'تعذر إرسال رمز التحقق.'},{status:500});}
}
