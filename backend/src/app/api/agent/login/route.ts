import { NextRequest,NextResponse } from 'next/server';
import { rateLimit,RateLimitPresets } from '@/server/middleware/rate-limit';
import { z,parseBody } from '@/lib/parse-body';
import { beginMobileOtp } from '@/server/auth/mobile-otp';
const loginSchema=z.object({phone:z.string().min(8).max(25)});
export async function POST(request:NextRequest){
  const limited=await rateLimit(request,RateLimitPresets.strict);if(limited)return NextResponse.json({success:false,error:'طلبات كثيرة. حاول لاحقًا.'},{status:429});
  try{const {data,error}=await parseBody(request,loginSchema);if(error)return error;
    const result=await beginMobileOtp('agent',data.phone);
    return result.status===200?NextResponse.json({success:true,requireOTP:true,phone:result.phone,expiresIn:result.expiresIn}):NextResponse.json({error:result.error},{status:result.status});
  }catch{return NextResponse.json({error:'تعذر إرسال رمز التحقق.'},{status:500});}
}
