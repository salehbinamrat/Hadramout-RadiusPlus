import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, intersectRouterScope } from '@/server/auth/tenant-scope';
import { decryptSecret } from '@/server/crypto/secret-vault';
import { disconnectSelectedVoucher, sessionFields } from '@/server/services/radius/verified-disconnect';
import { radiusTargets, sessionOwner } from '@/server/services/radius/target';
import { requirePermission } from '@/server/middleware/api-auth';
import { sendDisconnectRequest, applyProfileChangeToActiveSessions, testCoAConnection, testLocalCoA, isRadclientAvailable } from '@/server/services/radius/coa.service';

const unavailable = () => NextResponse.json({success:false,error:'لا توجد جلسة أو وجهة وحيدة مطابقة ضمن النطاق المحدد.'},{status:404});

export async function POST(request: NextRequest) {
  try {
    // Auth check: CoA operations require admin authentication
    const authCheck = await requirePermission('network.edit');
    if (!authCheck.authorized) return authCheck.response;

    const body = await request.json();
    const { action, username, attributes, fallbackToDisconnect } = body;

    const operator = await resolveSessionOperatorScope(authCheck.session);
    const routerId = typeof body.routerId === 'string' ? body.routerId : null;
    const scope = intersectRouterScope(operator,routerId,'id');
    if (!scope.allowed || (action==='test-local' && !operator.isGlobal)) return unavailable();
    const routers = await prisma.router.findMany({where:{isActive:true,authMode:'radius',...scope.where},
      select:{id:true,ipAddress:true,nasname:true,authMode:true,secret:true}});
    const targets = radiusTargets(routers);
    const nasipaddress = {in:[...targets.keys()]};
    const coaAvailable = await isRadclientAvailable();
    if (!coaAvailable) {
      return NextResponse.json({
        error: 'CoA not available - radclient not installed on server',
        suggestion: 'Install FreeRADIUS utils: apt install freeradius-utils',
      }, { status: 503 });
    }

    switch (action) {
      case 'test-local': {
        // Test radclient to local FreeRADIUS (just to verify radclient works)
        const result = await testLocalCoA();
        return NextResponse.json({
          success: result.success,
          action: 'test-local',
          result: { success:result.success },
        });
      }

      case 'test': {
        // Test CoA to specific NAS (MikroTik)
        const { host } = body;
        if (!host) {
          return NextResponse.json({ 
            error: 'host (NAS IP) is required for CoA test',
            example: { action: 'test', host: '192.0.2.1' },
          }, { status: 400 });
        }
        
        const secret = decryptSecret(targets.get(host)?.secret || '');
        if (!secret) return unavailable();
        
        const result = await testCoAConnection({ 
          host, 
          secret: secret || undefined,
        });
        return NextResponse.json({
          success: result.success,
          action: 'test',
          targetHost: host,
          result: { success:result.success },
        });
      }

      case 'disconnect': {
        if (typeof username !== 'string' || !username.trim()) {
          return NextResponse.json({ error: 'username is required' }, { status: 400 });
        }

        const matches = await prisma.radacct.findMany({take:2,
          where: {
            username, nasipaddress,
            ...(typeof body.sessionId === 'string' ? {acctsessionid:body.sessionId} : {}),
            acctstoptime: null,
          },
          select: sessionFields,
        });

        const session = matches.length === 1 ? matches[0] : null;
        if (!session?.nasipaddress) {
          return NextResponse.json({
            success: false,
            error: 'No active session found or NAS IP unknown',
            username,
          }, { status: 404 });
        }

        const router = targets.get(session.nasipaddress);
        if (!router?.secret || session.username !== username) return unavailable();
        const type = await sessionOwner(operator,router.id,username);
        if (!type) return unavailable();
        if (type === 'hotspot') {
          const success = await disconnectSelectedVoucher(router.id, session, sendDisconnectRequest);
          return NextResponse.json({
            success, action: 'disconnect', username, targetNas: session.nasipaddress,
            result: { success, disconnectAck: success },
          });
        }
        const secret = decryptSecret(router.secret);
        if (!secret) return unavailable();

        const result = await sendDisconnectRequest({
          username,
          acctSessionId: session.acctsessionid || undefined,
          nasIpAddress: session.nasipaddress,
          framedIpAddress: session.framedipaddress || undefined,
          nasSecret: secret || undefined,
        });

        // If successful, update radacct
        if (result.success && session) {
          await prisma.radacct.updateMany({
            where: { radacctid: session.radacctid, acctstoptime:null },
            data: {
              acctstoptime: new Date(),
              acctterminatecause: 'Admin-Reset',
            },
          });
        }

        return NextResponse.json({
          success: result.success,
          action: 'disconnect',
          username,
          targetNas: session.nasipaddress,
          result: { success:result.success },
        });
      }

      case 'update': {
        if (typeof username !== 'string' || !username.trim()) {
          return NextResponse.json({ error: 'username is required' }, { status: 400 });
        }

        if (!attributes) {
          return NextResponse.json({ error: 'attributes object is required' }, { status: 400 });
        }

        const matches = await prisma.radacct.findMany({take:2,
          where: {
            username, nasipaddress,
            ...(typeof body.sessionId === 'string' ? {acctsessionid:body.sessionId} : {}),
            acctstoptime: null,
          },
          select: {
            acctsessionid: true,
            nasipaddress: true,
            framedipaddress: true,
          },
        });

        const session = matches.length === 1 ? matches[0] : null;
        if (!session?.nasipaddress) {
          return NextResponse.json({
            success: false,
            error: 'No active session found or NAS IP unknown',
            username,
          }, { status: 404 });
        }

        const router = targets.get(session.nasipaddress);
        if (!router?.secret || !await sessionOwner(operator,router.id,username)) return unavailable();
        const secret = decryptSecret(router.secret);
        if (!secret) return unavailable();

        const result = await applyProfileChangeToActiveSessions(
          username,
          [{
            acctSessionId: session.acctsessionid || undefined,
            nasIpAddress: session.nasipaddress,
            framedIpAddress: session.framedipaddress || undefined,
            nasSecret: secret || undefined,
          }],
          {
            downloadSpeed: attributes.downloadSpeed,
            uploadSpeed: attributes.uploadSpeed,
            groupName: attributes.groupName,
            rateLimit: attributes.rateLimit,
          },
          { 
            fallbackToDisconnect: fallbackToDisconnect !== false,
            secret: secret || undefined,
          }
        );

        return NextResponse.json({
          success: result.success,
          action: result.action,
          username,
          targetNas: session.nasipaddress,
          results: result.results.map(item=>({success:item.success})),
        });
      }

      case 'sync-profile': {
        // Sync a profile change to all active sessions using that profile
        const { profileId } = body;
        
        if (!profileId) {
          return NextResponse.json({ error: 'profileId is required' }, { status: 400 });
        }

        const profile = await prisma.pppoeProfile.findUnique({
          where: { id: profileId },
        });

        if (!profile) {
          return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
        }

        const customers = buildPppoeScopeWhere(operator,routerId);
        if (!customers.allowed) return unavailable();
        const users = await prisma.pppoeUser.findMany({
          where: { profileId,...customers.where },
          select: { username:true,routerId:true },take:501,
        });
        const tooMany = () => NextResponse.json({error:'حدّد شبكة أصغر للمزامنة.'},{status:413});
        if (users.length>500) return tooMany();
        const owners = new Map(users.map(u=>[u.username,u.routerId]));
        const sessions = await prisma.radacct.findMany({
          where:{username:{in:users.map(u=>u.username)},nasipaddress,acctstoptime:null},
          select:{username:true,acctsessionid:true,nasipaddress:true,framedipaddress:true},take:501,
        });
        if (sessions.length>500) return tooMany();
        const results = [];
        for (const session of sessions) {
          const user = session;
          if (session.nasipaddress) {
            const router = targets.get(session.nasipaddress);
            if (!router || owners.get(user.username)!==router.id) continue;
            const secret = decryptSecret(router.secret || '');
            if (!secret) {
              results.push({username:user.username,success:false});
              continue;
            }
            const result = await applyProfileChangeToActiveSessions(
              user.username,
              [{
                acctSessionId: session.acctsessionid || undefined,
                nasIpAddress: session.nasipaddress,
                framedIpAddress: session.framedipaddress || undefined,
                nasSecret: secret || undefined,
              }],
              {
                downloadSpeed: profile.downloadSpeed,
                uploadSpeed: profile.uploadSpeed,
                groupName: profile.groupName,
              },
              { 
                fallbackToDisconnect: true,
                secret: secret || undefined,
              }
            );

            results.push({
              username: user.username,
              targetNas: session.nasipaddress,
              success: result.success,
              action: result.action,
            });
          }
        }

        return NextResponse.json({
          success: results.every(r=>r.success),
          action: 'sync-profile',
          profileId,
          profileName: profile.name,
          totalUsers: users.length,
          activeSessions: results.length,
          results,
        });
      }

      default:
        return NextResponse.json({
          error: 'Invalid action',
          validActions: ['disconnect', 'update', 'test', 'test-local', 'sync-profile'],
        }, { status: 400 });
    }
  } catch (error: any) {
    return NextResponse.json({
      error: 'Internal server error',
    }, { status: 500 });
  }
}

// GET - Check CoA status and get info
export async function GET() {
  try {
    // Auth check: CoA status requires admin authentication
    const authCheck = await requirePermission('network.view');
    if (!authCheck.authorized) return authCheck.response;

    const coaAvailable = await isRadclientAvailable();
    
    const scope = intersectRouterScope(await resolveSessionOperatorScope(authCheck.session),null,'id');
    if (!scope.allowed) return unavailable();
    const routers = await prisma.router.findMany({
      where: { isActive: true, authMode:"radius", ...scope.where },
      select: { id: true, name: true, nasname: true, ipAddress: true },
    });
    
    return NextResponse.json({
      available: coaAvailable,
      port: process.env.RADIUS_COA_PORT || '3799',
      info: {
        description: 'RADIUS Change of Authorization (CoA) API - sends CoA directly to MikroTik NAS',
        endpoints: {
          'POST /api/radius/coa': {
            actions: {
              'test-local': 'Test radclient to local FreeRADIUS',
              test: 'Test CoA to specific NAS (requires host parameter)',
              disconnect: 'Disconnect user session on MikroTik',
              update: 'Update session attributes (speed) on MikroTik',
              'sync-profile': 'Sync profile changes to all active sessions',
            },
          },
        },
        requirements: [
          'radclient installed (freeradius-utils)',
          'MikroTik: /radius incoming set accept=yes port=3799',
          'Router secret in database must match MikroTik RADIUS client secret',
        ],
        note: 'CoA is sent directly to MikroTik NAS IP (from radacct.nasipaddress), NOT to FreeRADIUS',
      },
      routers: routers.map(r => ({
        name: r.name,
        nasIp: r.nasname || r.ipAddress,
      })),
    });
  } catch (error: any) {
    return NextResponse.json({ error: 'تعذر قراءة حالة الخدمة' }, { status: 500 });
  }
}
