import { decryptSecretSafe } from '@/server/crypto/secret-vault';
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireRouterOperation } from '@/server/middleware/operation-access';
import { prisma } from '@/server/db/client';
const RouterOSAPI = require('node-routeros').RouterOSAPI;

interface MikrotikInterface {
  name: string;
  type: string;
  mtu: string;
  macAddress: string;
  running: boolean;
  disabled: boolean;
  comment?: string;
}

// GET - Get all interfaces from Mikrotik router
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requireRouterOperation(requirePermission('routers.view'), params);
  if (!authCheck.authorized) return authCheck.response;
  let client: { close(): unknown } | undefined;
  try {
    const { id: routerId } = await params;

    const router = await prisma.router.findUnique({
      where: { id: routerId },
    });

    if (!router || router.id !== routerId) {
      return NextResponse.json({ error: 'Router not found' }, { status: 404 });
    }

    if (!router.isActive) {
      return NextResponse.json({ error: 'Router is not active' }, { status: 400 });
    }

    // Connect to Mikrotik
    const conn = new RouterOSAPI({
      host: router.ipAddress,
      user: router.username,
      password: decryptSecretSafe(router.password),
      port: router.port || 8728,
      timeout: 10,
      tls: false,
    });
    client = conn;

    try {
      await conn.connect();
    } catch {
      return NextResponse.json({ error: 'تعذّر الاتصال بالراوتر.' }, { status: 503 });
    }

    try {
      const interfaces = await conn.write('/interface/print');

      const result: MikrotikInterface[] = interfaces.map((iface: any) => ({
        name: iface.name || '',
        type: iface.type || '',
        mtu: iface.mtu || iface['actual-mtu'] || '',
        macAddress: iface['mac-address'] || '',
        running: iface.running === 'true' || iface.running === true,
        disabled: iface.disabled === 'true' || iface.disabled === true,
        comment: iface.comment || '',
      }));

      // Filter only ethernet, sfp, vlan, bridge, bonding interfaces (relevant for uplinks)
      const relevantTypes = ['ether', 'sfp', 'sfp-sfpplus', 'vlan', 'bridge', 'bonding', 'combo'];
      const filtered = result.filter(iface =>
        relevantTypes.some(type => iface.type.toLowerCase().includes(type)) ||
        iface.name.toLowerCase().startsWith('ether') ||
        iface.name.toLowerCase().startsWith('sfp') ||
        iface.name.toLowerCase().startsWith('combo')
      );

      return NextResponse.json({
        success: true,
        router: {
          id: router.id,
          name: router.name,
          ipAddress: router.ipAddress,
        },
        interfaces: filtered,
        allInterfaces: result,
      }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch {
      return NextResponse.json({ error: 'تعذّرت قراءة منافذ الراوتر.' }, { status: 503 });
    }
  } catch {
    return NextResponse.json({ error: 'تعذّر تحميل بيانات الراوتر.' }, { status: 500 });
  } finally {
    try { await client?.close(); } catch { /* already disconnected */ }
  }
}
