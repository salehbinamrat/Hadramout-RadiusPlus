import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation, requireRouterOperation } from '@/server/middleware/operation-access';
import crypto from 'crypto';
import { prisma } from '@/server/db/client';

// GET - Get uplink connections for a router
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requireRouterOperation(requirePermission('routers.view'), params);
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id: routerId } = await params;

    const connections = await prisma.networkOLTRouter.findMany({
      where: { routerId },
      include: {
        olt: true,
      },
      orderBy: { priority: 'asc' },
    });

    return NextResponse.json({
      success: true,
      connections: connections.map((c: typeof connections[0]) => ({
        id: c.id,
        oltId: c.oltId,
        oltName: c.olt.name,
        oltIp: c.olt.ipAddress,
        oltLatitude: c.olt.latitude,
        oltLongitude: c.olt.longitude,
        uplinkPort: c.uplinkPort,
        priority: c.priority,
        isActive: c.isActive,
        createdAt: c.createdAt,
      })),
    });
  } catch (error: any) {
    console.error('Get uplinks error:', error);
    return NextResponse.json(
      { error: 'Failed to get uplink connections' },
      { status: 500 }
    );
  }
}

// POST - Add new uplink connection
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requireGlobalOperation(requirePermission('routers.manage'));
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id: routerId } = await params;
    const body = await request.json();
    const { oltId, uplinkPort, priority = 0 } = body;

    if (typeof oltId !== 'string' || !oltId.trim()) {
      return NextResponse.json({ error: 'OLT ID is required' }, { status: 400 });
    }

    const router = await prisma.router.findUnique({ where: { id: routerId } });
    if (!router) {
      return NextResponse.json({ error: 'Router not found' }, { status: 404 });
    }

    const olt = await prisma.networkOLT.findUnique({ where: { id: oltId } });
    if (!olt) {
      return NextResponse.json({ error: 'OLT not found' }, { status: 404 });
    }

    const existing = await prisma.networkOLTRouter.findUnique({
      where: { oltId_routerId: { oltId, routerId } },
    });

    if (existing) {
      return NextResponse.json(
        { error: 'Connection already exists between this router and OLT' },
        { status: 400 }
      );
    }

    const connection = await prisma.networkOLTRouter.create({
      data: {
        id: crypto.randomUUID(),
        oltId,
        routerId,
        uplinkPort,
        priority,
        isActive: true,
      },
      include: {
        olt: true,
        router: true,
      },
    });

    return NextResponse.json({
      success: true,
      connection: {
        id: connection.id,
        oltId: connection.oltId,
        oltName: connection.olt.name,
        routerId: connection.routerId,
        routerName: connection.router.name,
        uplinkPort: connection.uplinkPort,
        priority: connection.priority,
        isActive: connection.isActive,
      },
    });
  } catch (error: any) {
    console.error('Add uplink error:', error);
    return NextResponse.json(
      { error: 'Failed to add uplink connection' },
      { status: 500 }
    );
  }
}

// PUT - Update uplink connection
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requireGlobalOperation(requirePermission('routers.manage'));
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id: routerId } = await params;
    const body = await request.json();
    const { connectionId, oltId: _oltId, uplinkPort, priority, isActive } = body;

    if (typeof connectionId !== 'string' || !connectionId.trim()) {
      return NextResponse.json({ error: 'Connection ID is required' }, { status: 400 });
    }

    const connection = await prisma.networkOLTRouter.update({
      where: { id: connectionId, routerId },
      data: {
        ...(uplinkPort !== undefined && { uplinkPort }),
        ...(priority !== undefined && { priority }),
        ...(isActive !== undefined && { isActive }),
      },
      include: {
        olt: true,
      },
    });

    return NextResponse.json({
      success: true,
      connection: {
        id: connection.id,
        oltId: connection.oltId,
        oltName: connection.olt.name,
        uplinkPort: connection.uplinkPort,
        priority: connection.priority,
        isActive: connection.isActive,
      },
    });
  } catch (error: any) {
    if (error?.code === 'P2025') return NextResponse.json({ error: 'الربط غير موجود.' }, { status: 404 });
    return NextResponse.json(
      { error: 'Failed to update uplink connection' },
      { status: 500 }
    );
  }
}

// DELETE - Remove uplink connection
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requireGlobalOperation(requirePermission('routers.manage'));
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id: routerId } = await params;
    const { searchParams } = new URL(request.url);
    const connectionId = searchParams.get('connectionId');

    if (typeof connectionId !== 'string' || !connectionId.trim()) {
      return NextResponse.json({ error: 'Connection ID is required' }, { status: 400 });
    }

    await prisma.networkOLTRouter.delete({
      where: { id: connectionId, routerId },
    });

    return NextResponse.json({
      success: true,
      message: 'Uplink connection removed',
    });
  } catch (error: any) {
    if (error?.code === 'P2025') return NextResponse.json({ error: 'الربط غير موجود.' }, { status: 404 });
    return NextResponse.json(
      { error: 'Failed to delete uplink connection' },
      { status: 500 }
    );
  }
}
