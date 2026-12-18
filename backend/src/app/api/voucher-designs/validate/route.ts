import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { readBoundedDesign, validateVoucherDesign } from '@/lib/voucher-design-validation';
import { MAX_DESIGN_BYTES } from '@/lib/voucher-design-file';

export const runtime='nodejs';
let active=0;
const error=(message:string,status:number)=>NextResponse.json({success:false,error:message},{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
  const auth=await requirePermission('hotspot.manage');
  if(!auth.authorized)return auth.response;
  if(request.headers.get('sec-fetch-site')==='cross-site')return error('الطلب من مصدر غير مسموح.',403);
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return error('صيغة الطلب غير مدعومة.',415);
  if(Number(request.headers.get('content-length'))>MAX_DESIGN_BYTES)return error('حجم التصميم أكبر من الحد المسموح.',413);
  if(active>=2)return error('يوجد فحص جارٍ، حاول مرة أخرى.',429);
  active++;
  try{
    const raw=await readBoundedDesign(request);
    const result=await validateVoucherDesign(raw);
    return NextResponse.json({success:true,...result},{headers:{'Cache-Control':'no-store'}});
  }catch(e){
    if(e instanceof RangeError&&e.message==='size')return error('حجم التصميم أكبر من الحد المسموح.',413);
    return error('التصميم أو الصورة غير صالحين للفحص.',400);
  }finally{active--;}
}
