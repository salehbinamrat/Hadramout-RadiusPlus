import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { RouterOSAPI } from 'node-routeros';
import { sendDisconnectRequest, isRadclientAvailable } from '@/server/services/radius/coa.service';
import { disconnectSelectedVoucher, sessionFields } from '@/server/services/radius/verified-disconnect';
import { logActivity } from '@/server/services/activity-log.service';
import { requireAnyPermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { radiusTargets, sessionOwner } from '@/server/services/radius/target';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { invalidateDisplaySessions } from '@/server/services/mikrotik/display-sampler';
import { decryptSecret } from '@/server/crypto/secret-vault';

// A local id is only meaningful on the selected router and in its own active list.
async function removeLocal(router:{ipAddress:string|null;nasname:string;port:number|null;username:string|null;password:string|null},
    kind:string, id:string, username:string) {
  if (!['hotspot','pppoe'].includes(kind) || !/^\*[0-9a-f]+$/i.test(id) || !username) return false;
  const path = kind==='pppoe'?'/ppp/active':'/ip/hotspot/active';
  const api = new RouterOSAPI({host:router.ipAddress || router.nasname, port:router.port || 8728,
    user:router.username || '',password:decryptSecret(router.password || ''),timeout:5});
  try {
    await api.connect();
    const list = await api.write(path+'/print',['?.id='+id]);
    if (list.length!==1 || list[0]['.id']!==id || (list[0].name ?? list[0].user)!==username) return false;
    await api.write(path+'/remove',['=.id='+id]);
    return true;
  } finally { try { await api.close(); } catch {} }
}

export async function POST(request: NextRequest) {
  try {
    const authCheck = await requireAnyPermission(['customers.isolate', 'network.edit']);
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية فصل الجلسات.' }, { status: 403 });
    }

    const body = await request.json();
    const { sessionIds, usernames, routerId: requestedRouterId, useCoA: _useCoA } = body; // Support both session IDs or usernames, useCoA for PPPoE

    const routerScope = intersectRouterScope(operatorScope, typeof requestedRouterId === 'string' ? requestedRouterId : null, 'id');
    if (!routerScope.allowed) {
      return NextResponse.json({ error: 'ليس لديك صلاحية فصل جلسات هذه الشبكة.' }, { status: 403 });
    }

    const byId = Array.isArray(sessionIds);
    const input = byId ? sessionIds : usernames;
    if (!Array.isArray(input) || !input.length || input.length>500 ||
        input.some(s=>typeof s!=='string'||!s||s.length>1024) || (byId && usernames?.length)) {
      return NextResponse.json({error:'حدّد من 1 إلى 500 جلسة.'},{status:400});
    }
    const routers = await prisma.router.findMany({
      where: { isActive: true, ...(routerScope.where as Record<string, unknown>) },
      select: {
        id: true,
        name: true,
        nasname: true,
        ipAddress: true,
        username: true,
        password: true,
        port: true,
        secret: true, authMode:true,
      },
    });

    if (routers.length === 0) {
      return NextResponse.json(
        { error: 'No active routers configured' },
        { status: 400 }
      );
    }

    const targets = radiusTargets(routers);
    const allowedNasIps = [...targets.keys()];
    const coaAvailable = allowedNasIps.length>0 && await isRadclientAvailable();
    const results = [];
    for (const inputId of new Set<string>(input)) {
      const key = byId ? {sessionId:inputId} : {username:inputId};
      try {
        if (byId && inputId.startsWith('local:')) {
          const [rid,kind,id,name] = inputId.slice(6).split(':').map(decodeURIComponent);
          const local = routers.find(r=>r.authMode==='local' && r.id===rid);
          if (!local || !name) throw Error();
          if (operatorScope.allowedAreaId && !await prisma.pppoeUser.findFirst({
            where:{username:name,routerId:local.id,areaId:operatorScope.allowedAreaId},select:{id:true},
          })) throw Error();
          if (!await removeLocal(local,kind,id,name)) throw Error();
          invalidateDisplaySessions([local.id], kind === 'pppoe' ? 'pppoe' : 'hotspot');
          results.push({...key, username:name, type:kind, router:local.name, method:'api', success:true});
          continue;
        }
        const matches = await prisma.radacct.findMany({
          where:{...(byId ? {acctsessionid:inputId} : {username:inputId}),
            acctstoptime:null,nasipaddress:{in:allowedNasIps}},
          take:2,
          select:sessionFields,
        });
        if (matches.length!==1 || !coaAvailable) throw Error();
        const s = matches[0];
        const router = targets.get(s.nasipaddress);
        if (!router?.secret || !s.acctsessionid) throw Error();
        const type = await sessionOwner(operatorScope,router.id,s.username);
        if (!type) throw Error();
        if (type === 'hotspot') {
          if (!await disconnectSelectedVoucher(router.id, s, sendDisconnectRequest)) throw Error();
          results.push({...key,username:s.username,type,router:router.name,method:'coa',success:true,disconnectAck:true});
          continue;
        }
        const nasSecret = decryptSecret(router.secret);
        if (!nasSecret) throw Error();
        const result = await sendDisconnectRequest({username:s.username,acctSessionId:s.acctsessionid,
          nasIpAddress:s.nasipaddress,framedIpAddress:s.framedipaddress || undefined,nasSecret});
        if (!result.success) throw Error();
        await prisma.radacct.updateMany({
          where:{radacctid:s.radacctid,acctstoptime:null},
          data:{acctstoptime:new Date(),acctterminatecause:'Admin-Reset'},
        });
        results.push({...key, username:s.username,type,router:router.name,method:'coa',success:true});
      } catch {
        results.push({...key,success:false,error:'تعذر تأكيد الفصل. تحقق من الجلسة والراوتر المحدد.'});
      }
    }

    const successful = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;

    // Log activity
    try {
      const session = authCheck.session;
      await logActivity({
        userId: authCheck.userId,
        username: (session?.user as any)?.username || 'Admin',
        userRole: (session?.user as any)?.role,
        action: 'DISCONNECT_SESSION',
        description: `طلبات الفصل المؤكدة ${successful} من ${results.length}`,
        module: 'session',
        status: failed > 0 ? 'warning' : 'success',
        request,
        metadata: {
          total: results.length,
          successful,
          failed,
        },
      });
    } catch {
      console.error('تعذر تسجيل عملية الفصل');
    }

    return NextResponse.json({
      success: failed === 0,
      summary: {
        total: results.length,
        successful,
        failed,
      },
      results,
    });
  } catch {

    return NextResponse.json(
      { error: 'حدث خطأ داخلي أثناء فصل الجلسة.' },
      { status: 500 }
    );
  }
}
