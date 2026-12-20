import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { sessionSource } from '@/server/services/radius/session-page';
import { generateExcelBuffer, formatDuration } from '@/lib/utils/export';
import { requirePermission } from '@/server/middleware/api-auth';
import { formatWIB } from '@/lib/timezone';
import { parseSessionExport, resolveExportRouter, exactBytes, addBytes, sumBytes, displayBytes, parseRecordedBytes, parseRecordedDuration, SESSION_EXPORT_LIMIT } from '@/lib/session-export-policy';

export const dynamic='force-dynamic';
const noStore={'Cache-Control':'private, no-store'};
const error=(message:string,status:number)=>NextResponse.json({error:message},{status,headers:noStore});
type Row={username:string;acctsessionid:string;nasipaddress:string;framedipaddress:string;callingstationid:string;acctstarttime:string|null;acctstoptime:string|null;acctsessiontime:string|null;acctinputoctets:string|null;acctoutputoctets:string|null;acctterminatecause:string};
// radacct is a recorded accounting ledger, not a live RouterOS snapshot.
// Preserve its recorded wall-clock timestamps; do not shift historical data.
const recordedTime=(v:string|null)=>v??'';
export async function GET(req:NextRequest) {
  const auth=await requirePermission('sessions.view');
  if(!auth.authorized)return auth.response;
  const scope=parseSessionExport(req.nextUrl.searchParams);
  if(!scope)return error('مرشحات تصدير الجلسات غير صالحة.',400);
  let stage:'routers'|'query'|'normalize'|'pdf'|'excel'='routers';
  try{
    const operator = await resolveSessionOperatorScope(auth.session);
    const routerId = scope.routerId === 'all' ? null : scope.routerId;
    if (!intersectRouterScope(operator,routerId).allowed) {
      return error('ليس لديك صلاحية تصدير جلسات هذه الشبكة.',403);
    }
    const routers = await prisma.router.findMany({select:{id:true,name:true,nasname:true,ipAddress:true}});
    // Resolve against all recorded routers so cross-network NAS collisions also fail closed.
    const selected = resolveExportRouter(routers,routerId);
    if (selected.error) return error(selected.error==='ambiguous'?'عنوان NAS مشترك بين عدة راوترات؛ لا يمكن فصل السجل بدقة.':'الراوتر المحدد غير موجود.', selected.error==='ambiguous'?409:404);
    let addresses = selected.addresses;
    if (!routerId && !operator.isGlobal) {
      addresses = [];
      for (const id of operator.allowedRouterIds ?? []) {
        const resolved = resolveExportRouter(routers,id);
        if (resolved.error === 'ambiguous') return error('عنوان NAS مشترك بين عدة راوترات؛ لا يمكن فصل السجل بدقة.',409);
        if (resolved.addresses) addresses.push(...resolved.addresses);
      }
    }
    const source = sessionSource(operator,routerId,addresses,scope.type,scope.search,scope);
    stage='query';
    const raw = await prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT a.username,a.acctsessionid,a.nasipaddress,a.framedipaddress,a.callingstationid,
        DATE_FORMAT(a.acctstarttime,'%Y-%m-%d %H:%i:%s') AS acctstarttime,
        DATE_FORMAT(a.acctstoptime,'%Y-%m-%d %H:%i:%s') AS acctstoptime,
        CAST(a.acctsessiontime AS CHAR) AS acctsessiontime,CAST(a.acctinputoctets AS CHAR) AS acctinputoctets,
        CAST(a.acctoutputoctets AS CHAR) AS acctoutputoctets,a.acctterminatecause
      ${source} ORDER BY a.acctstarttime DESC,a.radacctid DESC LIMIT 10001`);
    stage='normalize';
    const rows=raw.map(r=>({...r,acctsessiontime:parseRecordedDuration(r.acctsessiontime),acctinputoctets:parseRecordedBytes(r.acctinputoctets),acctoutputoctets:parseRecordedBytes(r.acctoutputoctets)}));
    if(rows.length>SESSION_EXPORT_LIMIT)return error('يتجاوز التقرير 10,000 سجل. ضيّق نطاق التصدير؛ لم يُنشأ ملف ناقص.',422);
    const routerName=(ip:string)=>{const matches=routers.filter(r=>r.nasname===ip||r.ipAddress===ip);return matches.length===1?matches[0].name:ip;};
    const data=rows.map((r,i)=>{
      const total=addBytes(r.acctinputoctets,r.acctoutputoctets);
      return {no:i+1,username:r.username,sessionId:r.acctsessionid,nasIp:r.nasipaddress,router:routerName(r.nasipaddress),framedIp:r.framedipaddress,macAddress:r.callingstationid,startTime:recordedTime(r.acctstarttime),stopTime:r.acctstoptime?recordedTime(r.acctstoptime):'Active',duration:r.acctsessiontime===null?'N/A':formatDuration(r.acctsessiontime),upload:displayBytes(r.acctinputoctets),download:displayBytes(r.acctoutputoctets),total:displayBytes(total),uploadBytes:exactBytes(r.acctinputoctets),downloadBytes:exactBytes(r.acctoutputoctets),totalBytes:exactBytes(total),terminateCause:r.acctterminatecause};
    });
    const upload=sumBytes(rows.map(r=>r.acctinputoctets)),download=sumBytes(rows.map(r=>r.acctoutputoctets));
    if(scope.format==='pdf'){
      stage='pdf';
      // Existing client PDF font is not Arabic-capable. Keep ASCII PDF labels
      // until the separate Arabic renderer is qualified; Excel is localized.
      const headers=['No','Username','Router','Recorded start','Recorded stop','Duration','Upload','Download','Total','Session ID'];
      return NextResponse.json({pdfData:{title:'Hadramout RADIUS - Accounting records',headers,rows:data.map(d=>[d.no,d.username,d.router,d.startTime,d.stopTime,d.duration,d.upload,d.download,d.total,d.sessionId]),summary:[{label:'Recorded sessions',value:String(data.length)},{label:'Upload',value:displayBytes(upload)},{label:'Download',value:displayBytes(download)},{label:'Total',value:displayBytes(addBytes(upload,download))}],generatedAt:formatWIB(new Date(),'dd/MM/yyyy HH:mm')}},{headers:noStore});
    }
    const columns=[
      {key:'no',header:'م',width:6},{key:'username',header:'اسم المستخدم',width:20},{key:'sessionId',header:'معرف الجلسة',width:25},{key:'router',header:'الراوتر',width:18},{key:'nasIp',header:'عنوان NAS',width:16},{key:'framedIp',header:'عنوان IP',width:16},{key:'macAddress',header:'عنوان MAC',width:18},{key:'startTime',header:'وقت البداية في السجل',width:23},{key:'stopTime',header:'وقت النهاية في السجل',width:23},{key:'duration',header:'المدة',width:12},{key:'upload',header:'الرفع',width:16},{key:'download',header:'التنزيل',width:16},{key:'total',header:'الإجمالي',width:16},{key:'uploadBytes',header:'الرفع (بايت)',width:24},{key:'downloadBytes',header:'التنزيل (بايت)',width:24},{key:'totalBytes',header:'الإجمالي (بايت)',width:24},{key:'terminateCause',header:'سبب الانتهاء',width:22}];
    stage='excel';
    const buffer=await generateExcelBuffer(data,columns,'سجلات المحاسبة');
    const filename='Hadramout-Accounting-'+scope.mode+'-'+new Date().toISOString().slice(0,10)+'.xlsx';
    return new NextResponse(Buffer.from(buffer),{headers:{...noStore,'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="'+filename+'"'}});
  }catch(cause){
    // Only fixed stage names and allowlisted driver codes; no raw query, error
    // message, subscriber identity, connection URL, or credentials in logs.
    const prismaCode=cause instanceof Prisma.PrismaClientKnownRequestError && /^P\d{4}$/.test(cause.code)?cause.code:'unknown';
    const dbCode=cause instanceof Prisma.PrismaClientKnownRequestError?String(cause.meta?.code??''):'';
    console.error('Session accounting export failed',stage,prismaCode,/^\d{3,5}$/.test(dbCode)?dbCode:'unknown');
    return error('تعذر تصدير سجلات المحاسبة.',500);
  }
}
