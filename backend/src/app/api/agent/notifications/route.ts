import { readBoundedJson } from '@/lib/read-bounded-json';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requireAgentAuth } from '@/server/middleware/agent-auth';

/**
 * GET /api/agent/notifications
 * Get notifications for agent
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAgentAuth(request, 'notifications');
    if (!auth.authorized) return auth.response;
    const { agentId } = auth;

    const { searchParams } = new URL(request.url);
    const rawLimit = searchParams.get('limit') ?? '50';
    if (!/^[1-9]\d?$|^100$/.test(rawLimit)) {
      return NextResponse.json({ error: 'حد الإشعارات بين 1 و100.' }, { status: 400 });
    }
    const limit = Number(rawLimit);
    const after = searchParams.get('after');
    const where = { agentId, isRead: false };
    const headers = { 'Cache-Control': 'private, no-store' };
    if (searchParams.get('countOnly') === 'true') {
      const unreadCount = await prisma.agentNotification.count({ where });
      return NextResponse.json({ success: true, unreadCount }, { headers });
    }
    if (after && after.length > 191) return NextResponse.json({ error: 'مؤشر غير صالح.' }, { status: 400, headers });
    const page = await prisma.$transaction(async tx => {
      const anchor = after ? await tx.agentNotification.findFirst({
        where: { agentId, id: after }, select: { createdAt: true, id: true },
      }) : null;
      if (after && anchor?.id !== after) return null;
      const rows = await tx.agentNotification.findMany({
        where: {
          agentId, ...(anchor && { OR: [
            { createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } },
          ] }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      const unreadCount = await tx.agentNotification.count({ where });
      const notifications = rows.slice(0, limit);
      return { success: true, notifications, unreadCount,
        nextCursor: rows.length > limit ? notifications.at(-1)?.id : null };
    }, { isolationLevel: 'RepeatableRead' });
    return page ? NextResponse.json(page, { headers })
      : NextResponse.json({ error: 'أعد تحميل الإشعارات.' }, { status: 409, headers });
  } catch {
    console.error('Get agent notifications error');
    return NextResponse.json(
      { error: 'تعذر إتمام طلب الإشعارات.' },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/agent/notifications
 * Mark notifications as read
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await requireAgentAuth(request, 'notifications');
    if (!auth.authorized) return auth.response;
    const { agentId } = auth;

    let body;
    try {
      body = await readBoundedJson(request, 32 * 1024);
    } catch (error) {
      return NextResponse.json({ error: 'راجع طلب الإشعارات.' }, { status: error instanceof RangeError ? 413 : 400 });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'راجع طلب الإشعارات.' }, { status: 400 });
    }
    const { notificationIds, markAll } = body as Record<string, unknown>;

    if (markAll === true && Object.keys(body).length === 1) {
      await prisma.agentNotification.updateMany({
        where: {
          agentId,
          isRead: false,
        },
        data: {
          isRead: true,
        },
      });
    } else if ((markAll === undefined || markAll === false) && Array.isArray(notificationIds) && notificationIds.length > 0 && notificationIds.length <= 100 &&
        notificationIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 191)) {
      await prisma.agentNotification.updateMany({
        where: {
          agentId, isRead: false,
          id: {
            in: notificationIds,
          },
        },
        data: {
          isRead: true,
        },
      });
    } else {
      return NextResponse.json({ error: 'حدّد الإشعارات المطلوبة.' }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch {
    console.error('Mark agent notifications as read error');
    return NextResponse.json(
      { error: 'تعذر إتمام طلب الإشعارات.' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/agent/notifications
 * Delete a notification
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireAgentAuth(request, 'notifications');
    if (!auth.authorized) return auth.response;
    const { agentId } = auth;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id || id.length > 191) {
      return NextResponse.json(
        { error: 'حدّد الإشعار.' },
        { status: 400 }
      );
    }

    const result = await prisma.agentNotification.deleteMany({ where: { id, agentId } });
    if (!result.count) return NextResponse.json({ error: 'الإشعار غير موجود.' }, { status: 404 });

    return NextResponse.json({ success: true });
  } catch {
    console.error('Delete agent notification error');
    return NextResponse.json(
      { error: 'تعذر إتمام طلب الإشعارات.' },
      { status: 500 }
    );
  }
}
