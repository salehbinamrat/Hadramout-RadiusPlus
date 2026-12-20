import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { located, mapPagination, mapScopeToken } from '@/server/services/map-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';

interface AggregatedNode {
  id: string;
  type: 'OLT' | 'ODC' | 'ODP' | 'OTB' | 'JOINT_CLOSURE' | 'ROUTER';
  code: string;
  name: string;
  latitude: number;
  longitude: number;
  address: string | null;
  status: string;
  upstreamId: string | null;
  metadata: Record<string, unknown>;
}

/**
 * GET /api/network/nodes
 *
 * The unified map draws every infrastructure device on one canvas, so this
 * endpoint aggregates the REAL per-type tables (networkOLT, networkODC,
 * networkODP, network_otbs, network_joint_closures) into one normalized
 * node list. The generic `network_nodes` graph table stays empty because
 * every input form writes to the per-type tables — reading only that graph
 * made the unified map show nothing but customers.
 */
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('network.view');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const searchParams = request.nextUrl.searchParams;
    const operator = await resolveSessionOperatorScope(authCheck.session);
    const routerId = searchParams.get('routerId');
    const scope = intersectRouterScope(operator, routerId, 'id');
    if (!scope.allowed) return NextResponse.json({ error: 'تعذر عرض هذه الشبكة.' }, { status: 403 });

    const restricted = !operator.isGlobal || Object.keys(scope.where).length > 0;
    const oltScope = restricted ? { routers: { some: { isActive: true, router: scope.where } } } : {};
    const type = searchParams.get('type');
    const status = searchParams.get('status')?.toLowerCase();
    const search = searchParams.get('search');
    const page = Math.max(1, Math.min(100000, Number.parseInt(searchParams.get('page') || '', 10) || 1));
    const limit = Math.max(1, Math.min(10000, Number.parseInt(searchParams.get('limit') || '', 10) || 10000));

    const named = search ? { name: { contains: search } } : {};
    const byIp = search ? { OR: [named, { ipAddress: { contains: search } }] } : {};
    const byCode = search ? { OR: [named, { code: { contains: search } }] } : {};
    const base = { ...located, ...(status ? { status } : {}) };
    const olt = { ...base, ...oltScope, ...byIp };
    const odc = { ...base, ...named, ...(restricted ? { olt: oltScope } : {}) };
    const odp = { ...base, ...named, ...(restricted ? { OR: [{ olt: oltScope }, { odc: { olt: oltScope } }] } : {}) };
    const otb = { ...base, ...byCode, ...(restricted ? { olt: oltScope } : {}) };
    const joint = { ...base, ...byCode };
    const router = { ...located, ...scope.where, ...byIp, ...(status ? { isActive: status === 'active' } : {}) };
    const wants = (t: AggregatedNode['type']) => !type || type === t;

    // Page through the union by type, then name and ID. Each table contributes
    // only its intersection with this page. Count and rows use one snapshot.
    const { nodes, total } = await prisma.$transaction(async db => {
      const counts = await Promise.all([
        wants('JOINT_CLOSURE') && !restricted ? db.network_joint_closures.count({ where: joint }) : 0,
        wants('ODC') ? db.networkODC.count({ where: odc }) : 0,
        wants('ODP') ? db.networkODP.count({ where: odp }) : 0,
        wants('OLT') ? db.networkOLT.count({ where: olt }) : 0,
        wants('OTB') ? db.network_otbs.count({ where: otb }) : 0,
        wants('ROUTER') && (!status || ['active', 'inactive'].includes(status)) ? db.router.count({ where: router }) : 0,
      ]);
      const start = (page - 1) * limit;
      let total = 0;
      const [jcPage, odcPage, odpPage, oltPage, otbPage, routerPage] = counts.map(count => {
        const skip = Math.max(0, start - total);
        const take = Math.max(0, Math.min(count, start + limit - total) - skip);
        total += count;
        return { skip, take, orderBy: [{ name: 'asc' as const }, { id: 'asc' as const }] };
      });
      const common = { id: true, name: true, latitude: true, longitude: true } as const;
      const [jcs, odcs, odps, olts, otbs, routers] = await Promise.all([
        jcPage.take ? db.network_joint_closures.findMany({ ...jcPage, where: joint,
          select: { ...common, code: true, status: true } }) : [],
        odcPage.take ? db.networkODC.findMany({ ...odcPage, where: odc,
          select: { ...common, status: true, oltId: true, otbId: true, portCount: true, ponPort: true } }) : [],
        odpPage.take ? db.networkODP.findMany({ ...odpPage, where: odp,
          select: { ...common, status: true, odcId: true, oltId: true, parentOdpId: true, portCount: true } }) : [],
        oltPage.take ? db.networkOLT.findMany({ ...oltPage, where: olt,
          select: { ...common, status: true, ipAddress: true } }) : [],
        otbPage.take ? db.network_otbs.findMany({ ...otbPage, where: otb,
          select: { ...common, status: true, code: true, oltId: true, portCount: true } }) : [],
        routerPage.take ? db.router.findMany({ ...routerPage, where: router,
          select: { ...common, ipAddress: true, isActive: true, type: true } }) : [],
      ]);

      const nodes: AggregatedNode[] = [
        ...jcs.map((o): AggregatedNode => ({ ...o, type: 'JOINT_CLOSURE', address: null, upstreamId: null, metadata: {} })),
        ...odcs.map(({ oltId, otbId, portCount, ponPort, ...o }): AggregatedNode => ({
          ...o, type: 'ODC', code: o.name, address: null, upstreamId: oltId,
          metadata: { oltId, otbId, portCount, ponPort },
        })),
        ...odps.map(({ odcId, oltId, portCount, parentOdpId, ...o }): AggregatedNode => ({
          ...o, type: 'ODP', code: o.name, address: null, upstreamId: odcId,
          metadata: { odcId, oltId, portCount, parentOdpId },
        })),
        ...olts.map(({ ipAddress, ...o }): AggregatedNode => ({
          ...o, type: 'OLT', code: o.name, address: ipAddress, upstreamId: null, metadata: { ipAddress },
        })),
        ...otbs.map(({ oltId, portCount, ...o }): AggregatedNode => ({
          ...o, type: 'OTB', address: null, upstreamId: null, metadata: { oltId, portCount },
        })),
        ...routers.map((o): AggregatedNode => ({
          id: o.id, type: 'ROUTER', code: o.name, name: o.name,
          latitude: Number(o.latitude), longitude: Number(o.longitude),
          address: o.ipAddress, status: o.isActive ? 'active' : 'inactive', upstreamId: null,
          metadata: { ipAddress: o.ipAddress, routerType: o.type },
        })),
      ];
      return { nodes, total };
    }, { isolationLevel: 'RepeatableRead' });

    return NextResponse.json({
      success: true, data: nodes, scopeToken: mapScopeToken(operator, routerId),
      capabilities: { connections: !restricted }, pagination: mapPagination(page, limit, total),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json(
      { error: 'تعذّر تحميل أجهزة الشبكة.' },
      { status: 500 }
    );
  }
}

// POST /api/network/nodes - Create new network node (legacy graph table)
export async function POST(request: NextRequest) {
  const authCheck = await requireGlobalOperation(requirePermission('network.edit'));
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;
  try {

    const body = await request.json();
    const {
      type,
      code,
      name,
      latitude,
      longitude,
      address,
      status = 'active',
      upstreamId,
      metadata,
    } = body;

    // Validation
    if (!type || !code || !name || !latitude || !longitude) {
      return NextResponse.json(
        { error: 'Missing required fields: type, code, name, latitude, longitude' },
        { status: 400 }
      );
    }

    const existing = await prisma.network_nodes.findFirst({
      where: { code },
    });

    if (existing) {
      return NextResponse.json(
        { error: `Node with code '${code}' already exists` },
        { status: 409 }
      );
    }

    const node = await prisma.network_nodes.create({
      data: {
        id: `node_${Date.now()}_${Math.random().toString(36).substring(7)}`,
        type,
        code,
        name,
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        address,
        status,
        upstreamId,
        // Note: capacity, usedPorts, availablePorts now stored in metadata
        metadata: metadata || {},
      },
    });

    // Log activity
    await prisma.activityLog.create({
      data: {
        id: `log_${Date.now()}_${Math.random().toString(36).substring(7)}`,
        userId: authCheck.userId,
        username: (session.user as any)?.name || (session.user as any)?.username,
        action: 'CREATE_NETWORK_NODE',
        description: `Created network node: ${code} (${name})`,
        module: 'NETWORK',
        status: 'success',
        metadata: JSON.stringify({ nodeId: node.id, type, code }),
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Network node created successfully',
      data: node,
    });
  } catch (error: any) {
    console.error('[Network Nodes API] Create error:', error);
    return NextResponse.json(
      { error: 'Failed to create network node', details: error.message },
      { status: 500 }
    );
  }
}
