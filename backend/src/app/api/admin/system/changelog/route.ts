import { NextRequest, NextResponse } from 'next/server';
import { checkAuth } from '@/server/middleware/api-auth';
import { localUpdateChecks, repairCategories } from '@/server/update-tools';
import { prisma } from '@/server/db/client';
import { createHash } from 'node:crypto';
import {getAppVersion} from '@/server/app-version';
import { execFileSync } from 'node:child_process';
import { readServerUpdateStatus, readUpdateHistory, REQUEST_COMMAND } from '@/server/server-update';
import { panelOffer } from '@/server/panel-offer';
import { matchesApproval, FULL_SHA, SHA256 } from '@/server/server-update-policy';

export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
async function authorize(onActor?:(id:string)=>void) {
  const auth=await checkAuth();
  if (!auth.authorized) return auth.response;
  if (auth.session.user.role!=='SUPER_ADMIN'||typeof auth.userId!=='string'||!auth.userId) return json({error:'التحديث للمدير العام فقط.'},403);
  // A signed session may outlive role changes or account suspension.
  const current=await prisma.adminUser.findUnique({where:{id:auth.userId},select:{role:true,isActive:true}});
  if (current?.role!=='SUPER_ADMIN'||current.isActive!==true) return json({error:'التحديث للمدير العام النشط فقط.'},403);
  onActor?.(auth.userId);
  return null;
}
export async function GET(req:NextRequest) {
  try {
    const denied=await authorize();if(denied)return denied;
    if(req.nextUrl.searchParams.get('action')==='diagnostics')
      return json({success:true, diagnostics:{...await localUpdateChecks(),sameOrigin:req.headers.get('sec-fetch-site')==='same-origin'}});
    if(req.nextUrl.searchParams.get('action')==='status')return json({success:true,status:readServerUpdateStatus(),history:readUpdateHistory(),installedVersion:getAppVersion()});
    return json({success:true,...await panelOffer(req)});
  } catch {return json({error:'تعذر التحقق من التحديث.'},503);}
}
export async function POST(req:NextRequest) {
  try {
    const denied=await authorize();if(denied)return denied;
    if(req.headers.get('sec-fetch-site')!=='same-origin')return json({error:'الطلب من مصدر خارجي مرفوض.'},403);
    if(!req.headers.get('content-type')?.split(';')[0].trim().toLowerCase().match(/^application\/json$/))return json({error:'نوع الطلب غير صالح.'},415);
    const body=await req.json().catch(()=>null);
    if(body?.action==='repair-voucher-categories') {
      if(body.confirmed!==true || !Array.isArray(body.ids) || !body.ids.length || body.ids.length>2 ||
          body.ids.some((s:unknown)=>typeof s!=='string')) return json({error:'يلزم تأكيد الفئات الناقصة.'},400);
      const state=readServerUpdateStatus();
      if(state.phase==='running'||('recoveryRequired' in state && state.recoveryRequired))
        return json({error:'انتظر اكتمال التحديث أو الاستعادة.'},409);
      let actor='';
      const revoked=await authorize(id=>{actor=id});
      if(revoked)return revoked;
      if(!await repairCategories(actor,body.ids))return json({error:'تغيّرت الفئات أو تعارضت. أعد الفحص.'},409);
      return json({success:true});
    }
    if(!body||!['update','expand-antennas','restore-code'].includes(body.action)||typeof body.targetCommit!=='string'||!FULL_SHA.test(body.targetCommit)||
       typeof body.archiveSha256!=='string'||!SHA256.test(body.archiveSha256))return json({error:'حدد الإصدار الكامل المعتمد وبصمة الحزمة.'},400);
    if(typeof body.operationId!=='string'||!/^[0-9a-f]{32}$/.test(body.operationId)||body.confirmed!==true)
      return json({error:'تأكيد الطلب ومعرّف العملية مطلوبان.'},400);
    const previous=readServerUpdateStatus();
    if('recoveryRequired' in previous && previous.recoveryRequired)return json({error:'يلزم إكمال الاستعادة أولًا.'},409);
    if(previous.phase==='running')return json({error:'يوجد تحديث قيد التنفيذ.'},409);
    const update=await panelOffer(req, true);
    if(update.checks?.space===false)return json({error:'راجع المساحة المتاحة للتحديث والنسخ الاحتياطي.'},503);
    if(!update.checks.measurement)return json({error:'تعذّر تقدير حجم النسخ الاحتياطي.'},503);
    if(!update.checks.accounting)return json({error:'راجع فئات محاسبة الكروت في أدوات التحديث قبل بدء الصيانة.'},409);
    if(!update.ready)return json({error:'مشرف التحديث غير مجهز. راجع دليل الترقية الأولى.'},503);
    if(!update.hasUpdate||!matchesApproval(update.approval,body.targetCommit,body.archiveSha256))return json({error:'تغير الإصدار المعتمد أو تعذر التحقق منه. أعد الفحص.'},409);
    const restored='restored' in update?update.restored:null;
    const action=restored?'restore-code':update.approval?.schemaPolicy==='airmax-24-to-25'?'expand-antennas':'update';
    if(body.action!==action || (action!=='update' && (body.baseCommit!==update.localCommit ||
        (body.restoreSource??null)!==restored))) return json({error:'تغيّر نوع العملية أو مصدرها. راجع العرض من جديد.'},409);
    try {
      // Recheck the live account after network I/O. Only a pseudonymous, fixed-length actor enters the journal.
      let actor='';
      const revoked=await authorize(id=>{actor=createHash('sha256').update(id).digest('hex')});
      if(revoked)return revoked;
      const args=[body.targetCommit,body.archiveSha256,body.operationId,actor];
      if(process.getuid?.()===0)execFileSync(REQUEST_COMMAND,args,{timeout:5000,stdio:'ignore'});
      else execFileSync('/usr/bin/sudo',['-n',REQUEST_COMMAND,...args],{timeout:5000,stdio:'ignore'});
    }catch{return json({error:'لم يؤكد مشرف الخادم قبول الطلب. تحقق من الحالة قبل إعادة المحاولة.',status:readServerUpdateStatus()},409);}
    const status=readServerUpdateStatus();
    if (status.phase==='idle' || !('targetCommit' in status) || status.targetCommit!==body.targetCommit || !('operationId' in status) || status.operationId!==body.operationId ||
        (status.phase!=='running' && status.phase!=='done')) {
      return json({error:'لم تتأكد مطابقة حالة الخادم للإصدار المطلوب. راجع الحالة قبل المحاولة.',status},409);
    }
    return json({success:true,status},202);
  }catch{return json({error:'تعذر بدء التحديث.'},503);}
}
