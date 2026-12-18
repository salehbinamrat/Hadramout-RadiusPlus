import { evaluateNodeHealth } from '@/server/network/health-evaluator';
import { NextResponse } from 'next/server';
import { connect } from 'node:net';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { approvedStarlinkEndpoint, parseTerminal } from '@/lib/network/starlink-inventory';

import { expectedStarlinkIdentity, readStarlinkDiagnostics } from '@/lib/network/starlink-diagnostics';

export const runtime = 'nodejs';
const select = { id:true,name:true,site:true,kitNumber:true,endpointKey:true,latitude:true,longitude:true,notes:true,updatedAt:true } as const;
const fail = (error: string,status: number) => NextResponse.json({success:false,error},{status});
const idValid = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
export async function GET() {
  const auth = await requirePermission('network.view');
  if (!auth.authorized) return auth.response;
  try {
    const terminals = await prisma.starlinkTerminal.findMany({select,orderBy:{name:'asc'},take:501});
    if (terminals.length > 500) return fail('تجاوز السجل الحد المدعوم للعرض.',409);
    return NextResponse.json({success:true,terminals});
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
  let id: string; let data;
  try {
    const body = await request.json();
    if (!body || !idValid(body.id)) throw new Error('invalid');
    id = body.id; const {id: _id,...fields} = body; data = parseTerminal(fields);
  } catch { return fail('تحقق من بيانات الجهاز والإحداثيات.',400); }
  try {
    const terminal = await prisma.starlinkTerminal.update({where:{id},data,select});
    return NextResponse.json({success:true,terminal});
  } catch (error) {
    const code = (error as {code?:string}).code;
    if (code === 'P2002') return fail('رقم الجهاز أو معرّف الاتصال مسجل مسبقاً.',409);
    if (code === 'P2025') return fail('الجهاز غير موجود.',404);
    return fail('تعذر تعديل الجهاز.',500);
  }
}

// Manual read-only checks only; both actions share the bounded per-host concurrency.
const activeProbes = new Set<string>();
export async function PATCH(request: Request) {
  const auth = await requirePermission('network.edit');
  if (!auth.authorized) return auth.response;
  let id: string; let action: 'reachability'|'diagnostics';
  try { const body = await request.json(); if (!idValid(body?.id)||Object.keys(body).some(k=>k!=='id'&&k!=='action')||(body.action!==undefined&&body.action!=='reachability'&&body.action!=='diagnostics')) throw new Error('invalid'); id=body.id; action=body.action??'reachability'; }
  catch { return fail('معرّف الجهاز غير صالح.',400); }
  try {
    const terminal = await prisma.starlinkTerminal.findUnique({where:{id},select:{endpointKey:true}});
    if (!terminal) return fail('الجهاز غير موجود.',404);
    const host = approvedStarlinkEndpoint(terminal.endpointKey);
    if (!host) return NextResponse.json({success:true,state:'unconfigured',checkedAt:new Date().toISOString()});
    if (activeProbes.has(host) || activeProbes.size >= 4) return fail('يوجد فحص جارٍ. أعد المحاولة.',429);
    activeProbes.add(host);
    try {
      if(action==='diagnostics'){
        const expected=expectedStarlinkIdentity(terminal.endpointKey);
        const result=await readStarlinkDiagnostics(host,expected);
        return NextResponse.json({success:true,...result,checkedAt:new Date().toISOString()});
      }
      const probeStart = Date.now();
      const reachable = await new Promise<boolean>(resolve => {
        const socket = connect({host,port:9200});
        const finish = (value:boolean) => { socket.destroy(); resolve(value); };
        socket.setTimeout(2500);
        socket.once('connect',()=>finish(true));
        socket.once('timeout',()=>finish(false));
        socket.once('error',()=>finish(false));
      });
      const latencyMs = Math.max(1, Date.now() - probeStart);
      const health = evaluateNodeHealth({ id, name: String(terminal.endpointKey || 'Starlink'), reachable, latencyMs, packetLossPct: reachable ? 0 : 100 });
      return NextResponse.json({success:true,state:reachable?'port-reachable':'port-unreachable',latencyMs,health:{severity:health.severity,reasons:health.reasons},checkedAt:new Date().toISOString()});
    } finally { activeProbes.delete(host); }
  } catch { return fail('تعذر تنفيذ فحص الوصول.',500); }
}
