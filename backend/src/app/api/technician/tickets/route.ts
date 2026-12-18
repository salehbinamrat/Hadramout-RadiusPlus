import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { prisma } from '@/server/db/client';
import { TECH_JWT_SECRET } from '@/server/auth/technician-secret';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';
import { canReadTechnicianTicket, readTechnicianThread } from '@/lib/technician-ticket-read';
import { encodeAttachments, messageText, parseAttachmentInput } from '@/lib/ticket-attachments';
import { planTechnicianClaim, executeTechnicianClaim } from '@/lib/technician-ticket-claim';

async function verifyTechnician(req: NextRequest) {
  const token = req.cookies.get('technician-token')?.value;
  if (!token) return null;
  try {
    const secret = TECH_JWT_SECRET;
    const { payload } = await jwtVerify(token, secret);
    if (payload.type === 'admin_user') {
      const adminUser = await prisma.adminUser.findUnique({
        where: { id: payload.id as string },
        select: { id: true, name: true, phone: true, isActive: true, role: true },
      });
      if (!adminUser?.isActive || adminUser.role !== 'TECHNICIAN') return null;
      return { id: adminUser.id, name: adminUser.name ?? '', phoneNumber: adminUser.phone ?? '', isActive: true };
    }
    const tech = await prisma.technician.findUnique({
      where: { id: payload.id as string },
      select: { id: true, name: true, phoneNumber: true, isActive: true },
    });
    return tech?.isActive ? tech : null;
  } catch {
    return null;
  }
}

// GET — list tickets: open/unassigned OR assigned to this technician
export async function GET(req: NextRequest) {
  const tech = await verifyTechnician(req);
  if (!tech) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);

  // ?ticketId= returns that ticket's conversation. The portal used the admin
  // messages API, which needs an admin session, so it always got 401.
  const ticketId = searchParams.get('ticketId');
  if (ticketId) {
    // A consistent snapshot prevents checking an old assignment and then reading
    // messages written after the ticket has been reassigned.
    const messages = await prisma.$transaction(tx => readTechnicianThread(
      tech.id,
      () => tx.ticket.findUnique({
        where: { id: ticketId },
        select: { assignedToId: true, assignedToType: true, targetTechnicianIds: true },
      }),
      () => tx.ticketMessage.findMany({
        where: { ticketId },
        orderBy: { createdAt: 'asc' },
      }),
    ), { isolationLevel: 'RepeatableRead' });
    const headers = { 'Cache-Control': 'private, no-store' };
    if (messages === null) return NextResponse.json({ error: 'التذكرة غير موجودة' }, { status: 404, headers });
    // Internal notes remain available to authorized technicians.
    return NextResponse.json(messages, { headers });
  }

  const status = searchParams.get('status') || undefined;
  const priority = searchParams.get('priority') || undefined;
  const mine = searchParams.get('mine') === 'true';
  const search = searchParams.get('search') || undefined;

  const where: Record<string, unknown> = {};

  const scopeConditions: Record<string, unknown>[] = [];
  if (mine) {
    scopeConditions.push({ assignedToId: tech.id, assignedToType: 'TECHNICIAN' });
  } else {
    // Unassigned tickets: dispatched to everyone (no target list) or to this technician.
    scopeConditions.push({ assignedToId: null, OR: [{ targetTechnicianIds: null }, { targetTechnicianIds: { contains: `"${tech.id}"` } }] });
    scopeConditions.push({ assignedToId: tech.id, assignedToType: 'TECHNICIAN' });
  }
  const andConditions: Record<string, unknown>[] = [{ OR: scopeConditions }];

  if (status) where.status = status;
  if (priority) where.priority = priority;
  if (search) {
    andConditions.push({
      OR: [
        { ticketNumber: { contains: search } },
        { subject: { contains: search } },
        { customerName: { contains: search } },
        { customerPhone: { contains: search } },
      ],
    });
  }
  where.AND = andConditions;

  const tickets = await prisma.ticket.findMany({
    where,
    include: {
      category: { select: { id: true, name: true, color: true } },
      customer: { select: { id: true, username: true, name: true, phone: true } },
      _count: { select: { messages: true } },
    },
    orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    take: 100,
  });

  // SQL substring matching is only a candidate filter; strict JSON and exact identity
  // are required before returning any customer or ticket information.
  const visibleTickets = tickets.filter(ticket => canReadTechnicianTicket(ticket, tech.id, mine));
  return NextResponse.json({ tickets: visibleTickets }, { headers: { 'Cache-Control': 'private, no-store' } });
}

// PATCH — assign, update status, or add reply
export async function PATCH(req: NextRequest) {
  const tech = await verifyTechnician(req);
  if (!tech) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'بيانات الطلب غير صالحة.' }, { status: 400 });
  }
  const { ticketId, action, message, attachments, isInternal } = body as Record<string, unknown>;

  if (typeof ticketId !== 'string' || !ticketId.trim() || typeof action !== 'string' ||
      !['claim', 'update_status', 'reply'].includes(action)) {
    return NextResponse.json({ error: 'معرف التذكرة والإجراء الصحيح مطلوبان.' }, { status: 400 });
  }

  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) return NextResponse.json({ error: 'التذكرة غير موجودة' }, { status: 404 });

  if (action === 'claim') {
    const decision = planTechnicianClaim(ticket, tech.id);
    if (decision.kind === 'deny') {
      return NextResponse.json({ error: decision.error }, { status: decision.status });
    }
    if (decision.kind === 'already') return NextResponse.json({ ticket });

    // The conditional write, history message and read are atomic. A competing claim,
    // reassignment, closure or dispatch change invalidates the snapshot.
    const updated = await prisma.$transaction(tx => executeTechnicianClaim(
      decision.where,
      where => tx.ticket.updateMany({
        where,
        data: {
          assignedToId: tech.id,
          assignedToType: 'TECHNICIAN',
          status: 'IN_PROGRESS',
        },
      }),
      async () => {
        await tx.ticketMessage.create({
          data: {
            id: crypto.randomUUID(),
            ticketId,
            senderType: 'TECHNICIAN',
            senderId: tech.id,
            senderName: tech.name,
            message: `استلم الفني ${tech.name} التذكرة وبدأ معالجتها.`,
            isInternal: false,
          },
        });
      },
      () => tx.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
    ));
    if (!updated) {
      return NextResponse.json({ error: 'تغيرت حالة التذكرة أو إسنادها. حدّث القائمة وحاول مجددًا.' }, { status: 409 });
    }
    // Notify admin: technician claimed the ticket
    try {
      await createAdminNotification({
        data: {
          type: 'ticket_claimed',
          title: 'استلم الفني تذكرة',
          message: `${tech.name} استلم التذكرة رقم ${ticket.ticketNumber}: "${ticket.subject}"`,
          link: `/admin/tickets/${ticketId}`,
        },
      });
    } catch { /* ignore */ }
    return NextResponse.json({ ticket: updated });
  }

  if (action === 'update_status') {
    // Status tiket hanya boleh diubah admin.
    return NextResponse.json({ error: 'يمكن للإدارة فقط تغيير حالة التذكرة.' }, { status: 403 });
  }

  if (action === 'reply') {
    if (ticket.assignedToId !== tech.id || ticket.assignedToType !== 'TECHNICIAN') {
      return NextResponse.json({ error: 'التذكرة غير مسندة إليك.' }, { status: 403 });
    }
    if (ticket.status === 'CLOSED') {
      return NextResponse.json({ error: 'التذكرة مغلقة.' }, { status: 409 });
    }
    if (message !== undefined && message !== null && typeof message !== 'string') {
      return NextResponse.json({ error: 'نص الرسالة غير صالح.' }, { status: 400 });
    }
    if (isInternal !== undefined && typeof isInternal !== 'boolean') {
      return NextResponse.json({ error: 'نوع الرد غير صالح.' }, { status: 400 });
    }
    const files = parseAttachmentInput(attachments);
    if (files === null) {
      return NextResponse.json({ error: 'المرفقات غير صالحة' }, { status: 400 });
    }
    const text = messageText(typeof message === 'string' ? message.trim() : undefined, files.length);
    if (!text) {
      return NextResponse.json({ error: 'أدخل رسالة أو أرفق ملفًا' }, { status: 400 });
    }
    // An internal note stays between admin and technicians. The customer is not told about it.
    const internal = isInternal === true;
    const reply = await prisma.$transaction(async tx => {
      // Lock and recheck assignment/status before storing a reply.
      const changed = await tx.ticket.updateMany({
        where: { id: ticketId, assignedToId: tech.id, assignedToType: 'TECHNICIAN', status: { not: 'CLOSED' } },
        data: { lastResponseAt: new Date() },
      });
      if (changed.count !== 1) return null;
      const msg = await tx.ticketMessage.create({
        data: {
          id: crypto.randomUUID(),
          ticketId,
          senderType: 'TECHNICIAN',
          senderId: tech.id,
          senderName: tech.name,
          message: text,
          isInternal: internal,
          attachments: encodeAttachments(files),
        },
      });
      const current = await tx.ticket.findUniqueOrThrow({ where: { id: ticketId }, select: { customerId: true } });
      return { msg, customerId: current.customerId };
    });
    if (!reply) return NextResponse.json({ error: 'تغير إسناد التذكرة أو أُغلقت.' }, { status: 409 });
    const { msg, customerId } = reply;
    if (customerId && !internal) {
      try {
        const { sendWebPushToUser } = await import('@/server/services/push-notification.service');
        await sendWebPushToUser(customerId, {
          title: '💬 رد جديد على تذكرتك',
          body: `${tech.name}: ${text.substring(0, 100)}`,
          url: '/customer/tickets',
          tag: 'ticket-reply',
        });
      } catch { /* ignore */ }
    }
    return NextResponse.json({ message: msg });
  }

  return NextResponse.json({ error: 'الإجراء غير معروف' }, { status: 400 });
}
