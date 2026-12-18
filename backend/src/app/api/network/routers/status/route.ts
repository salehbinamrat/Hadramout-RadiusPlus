import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
const RouterOSAPI = require('node-routeros').RouterOSAPI;
import { prisma } from '@/server/db/client';
import { decryptSecretSafe } from '@/server/crypto/secret-vault';
import {
  AlertCooldownTracker,
  evaluateNodeHealth,
  runBoundedConcurrency,
  type HealthSeverity,
} from '@/server/network/health-evaluator';

const routerAlertTracker = new AlertCooldownTracker(10 * 60 * 1000);

export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('routers.view');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const body = await request.json();
    const { routerIds } = body;

    if (!routerIds || !Array.isArray(routerIds)) {
      return NextResponse.json(
        { error: 'مصفوفة معرفات الراوترات مطلوبة' },
        { status: 400 }
      );
    }

    const routers = await prisma.router.findMany({
      where: {
        id: { in: routerIds },
      },
    });

    const statusMap: Record<
      string,
      {
        online: boolean;
        identity?: string;
        uptime?: string;
        latencyMs?: number;
        health?: { severity: HealthSeverity; reasons: string[] };
        alertAction?: 'alert' | 'recovery' | 'suppress';
      }
    > = {};

    await runBoundedConcurrency(routers, 6, async (router) => {
      const startedAt = Date.now();
      try {
        const conn = new RouterOSAPI({
          host: router.ipAddress,
          user: router.username,
          password: decryptSecretSafe(router.password),
          port: router.port || 8728,
          timeout: 5,
          tls: false,
        });
        conn.on('error', (e: any) =>
          console.error(`[ROUTER_STATUS] RouterOSAPI socket error for ${router.name}:`, e?.message || e)
        );

        await conn.connect();
        const latencyMs = Math.max(1, Date.now() - startedAt);

        let identity = null;
        let resource = null;

        try {
          identity = await conn.write('/system/identity/print');
        } catch (e) {
          console.log('Identity check failed:', e);
        }

        try {
          resource = await conn.write('/system/resource/print');
        } catch (e) {
          console.log('Resource check failed:', e);
        }

        try {
          conn.close();
        } catch (_e) {
          // Ignore close errors
        }

        const report = evaluateNodeHealth({
          id: router.id,
          name: router.name,
          reachable: true,
          latencyMs,
          packetLossPct: 0,
        });
        const alertAction = routerAlertTracker.shouldNotify(router.id, report.severity);

        statusMap[router.id] = {
          online: true,
          identity: identity?.[0]?.name || identity?.[0]?.['name'] || 'Unknown',
          uptime: resource?.[0]?.uptime || resource?.[0]?.['uptime'] || 'Unknown',
          latencyMs,
          health: { severity: report.severity, reasons: report.reasons },
          alertAction,
        };
      } catch (error: any) {
        const latencyMs = Math.max(1, Date.now() - startedAt);
        console.error(`Router ${router.name} (${router.ipAddress}) status check failed:`, error.message || error.errno);
        const report = evaluateNodeHealth({
          id: router.id,
          name: router.name,
          reachable: false,
          latencyMs,
          packetLossPct: 100,
        });
        const alertAction = routerAlertTracker.shouldNotify(router.id, report.severity);
        statusMap[router.id] = {
          online: false,
          latencyMs,
          health: { severity: report.severity, reasons: report.reasons },
          alertAction,
        };
      }
    });

    return NextResponse.json({ statusMap });
  } catch (error) {
    console.error('Check router status error:', error);
    return NextResponse.json(
      { error: 'تعذر فحص حالة الراوترات' },
      { status: 500 }
    );
  }
}
