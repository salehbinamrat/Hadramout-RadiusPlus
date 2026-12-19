import { NextResponse } from 'next/server';
import { connect } from 'node:net';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { approvedStarlinkEndpoint, parseTerminal, inventoryQuery, terminalVersion } from '@/lib/network/starlink-inventory';

import { expectedStarlinkIdentity, readStarlinkDiagnostics, starlinkReadiness, diagnosticTools } from '@/lib/network/starlink-diagnostics';

export const runtime = 'nodejs';
const select = { id:true,name:true,site:true,kitNumber:true,endpointKey:true,latitude:true,longitude:true,notes:true,updatedAt:true } as const;
const headers = {'Cache-Control':'private, no-store'};
const fail = (error: string,status: number) => NextResponse.json({success:false,error},{status,headers});
const idValid = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
export async function GET(request: Request) {
  const auth = await requirePermission('network.view');
  if (!auth.authorized) return auth.response;
  const query = inventoryQuery(new URL(request.url).searchParams);
  if (!query) return fail('تحقق من رقم الصفحة وعبارة البحث.',400);
  const {where,page,limit,skip} = query;
  try {
    const readiness = starlinkReadiness();
    const [[total,rows],tools] = await Promise.all([
      prisma.$transaction([
        prisma.starlinkTerminal.count({where}),
        prisma.starlinkTerminal.findMany({where,select,orderBy:[{name:'asc'},{id:'asc'}],skip,take:limit}),
      ], {isolationLevel:'RepeatableRead'}),
      diagnosticTools(),
    ]);
    const terminals = rows.map(t=>({...t,...readiness(t.endpointKey)}));
    return NextResponse.json({success:true,terminals,tools,total,page,pageSize:limit,hasMore:skip + rows.length < total},{headers});
  } catch { return fail('تعذر تحميل أجهزة ستارلينك.',500); }
}
export async function POST(request: Request) {
  const auth = await requirePermission('network.edit');
  if (!auth.authorized) return auth.response;
  let data;
  try { data = parseTerminal(await request.json()); } catch { return fail('تحقق من بيانات الجهاز والإحداثيات.',400); }
  try {
    const terminal = await prisma.starlinkTerminal.create({data,select});
    return NextResponse.json({success:true,terminal},{status:201});
  } catch (error) {
    if ((error as {code?:string}).code === 'P2002') return fail('رقم الجهاز أو معرّف الاتصال مسجل مسبقاً.',409);
    return fail('تعذر حفظ الجهاز.',500);
  }
}
export async function PUT(request: Request) {
  const auth = await requirePermission('network.edit');
  if (!auth.authorized) return auth.response;
  let id: string; let data; let version;
  try {
    const body = await request.json();
    if (!body || !idValid(body.id)) throw new Error('invalid');
    id = body.id; const {id: _id,updatedAt,...fields} = body;
    version = terminalVersion(updatedAt); data = parseTerminal(fields);
  } catch { return fail('تحقق من بيانات الجهاز والإحداثيات.',400); }
  try {
    const terminal = await prisma.starlinkTerminal.update({where:{id,updatedAt:version},data,select});
    return NextResponse.json({success:true,terminal});
  } catch (error) {
    const code = (error as {code?:string}).code;
    if (code === 'P2002') return fail('رقم الجهاز أو معرّف الاتصال مسجل مسبقاً.',409);
    if (code === 'P2025' && version) return fail('تغيّر السجل منذ فتحه. حدّث القائمة وافتح السجل من جديد.',409);
    if (code === 'P2025') return fail('الجهاز غير موجود.',404);
    return fail('تعذر تعديل الجهاز.',500);
  }
}

// Manual read-only checks only; both actions share the bounded per-host concurrency.
const activeProbes = new Set<string>();
export async function PATCH(request: Request) {
  const auth = await requirePermission('network.edit');
  if (!auth.authorized) return auth.response;
  let id: string; let action: 'reachability'|'diagnostics'; let version;
  try {
    const body = await request.json();
    if (!idValid(body?.id) || Object.keys(body).some(k=>!['id','action','updatedAt'].includes(k)) ||
        (body.action!==undefined && body.action!=='reachability' && body.action!=='diagnostics')) throw Error('invalid');
    id=body.id; action=body.action??'reachability'; version=terminalVersion(body.updatedAt);
  } catch { return fail('بيانات طلب الفحص غير صالحة.',400); }
  try {
    const terminal = await prisma.starlinkTerminal.findUnique({where:{id},select:{endpointKey:true,updatedAt:true}});
    if (!terminal) return fail('الجهاز غير موجود.',404);
    if (version && version.getTime()!==terminal.updatedAt.getTime()) return fail('تغيّر سجل الجهاز. حدّث القائمة قبل الفحص.',409);
    const checked = (result:object) => NextResponse.json({
      success:true, ...result, updatedAt:terminal.updatedAt, checkedAt:new Date().toISOString(),
    },{headers});
    const host = approvedStarlinkEndpoint(terminal.endpointKey);
    if (!host) return checked({state:'unconfigured'});
    if (activeProbes.has(host) || activeProbes.size >= 4) return fail('يوجد فحص جارٍ. أعد المحاولة.',429);
    activeProbes.add(host);
    try {
      if(action==='diagnostics'){
        const expected=expectedStarlinkIdentity(terminal.endpointKey);
        const result=await readStarlinkDiagnostics(host,expected);
        return checked(result);
      }
      const probeStart = performance.now();
      const reachable = await new Promise<boolean>(resolve => {
        const socket = connect({host,port:9200});
        const finish = (value:boolean) => { socket.destroy(); resolve(value); };
        socket.setTimeout(2500);
        socket.once('connect',()=>finish(true));
        socket.once('timeout',()=>finish(false));
        socket.once('error',()=>finish(false));
      });
      // A TCP handshake measures management access only. Failure duration is not network latency.
      const elapsedMs = Math.max(1,Math.round(performance.now()-probeStart));
      return checked({
        state:reachable?'port-reachable':'port-unreachable',elapsedMs,latencyMs:reachable?elapsedMs:null,
        health:{scope:'management-port', severity:reachable?'reachable':'unreachable',
          reasons:reachable?[]:['تعذّر الاتصال بمنفذ إدارة الصحن.']},
      });
    } finally { activeProbes.delete(host); }
  } catch { return fail('تعذر تنفيذ فحص الوصول.',500); }
}
