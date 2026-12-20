import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';

// Auth helper (shared pattern from other customer routes)
async function verifyCustomerToken(request: NextRequest) {
  try {
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return null;

    const session = await prisma.customerSession.findFirst({
      where: {
        token,
        verified: true,
        expiresAt: { gt: new Date() },
      },
      select: { userId: true, token: true },
    });
    if (!session || session.token !== token) return null;

    return await prisma.pppoeUser.findUnique({
      where: { id: session.userId },
      select: { id: true },
    });
  } catch {
    return null;
  }
}

// PATCH - Mark notification(s) as read
export async function PATCH(request: NextRequest) {
  const user = await verifyCustomerToken(request);
  if (!user) {
    return NextResponse.json({ success: false, error: 'يلزم تسجيل الدخول' }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => null);
    const input: unknown = body?.eventKeys;
    if (!Array.isArray(input) || !input.length || input.length > 100 ||
        input.some(k => typeof k !== 'string' || k.length > 191 ||
          !/^(paid|pkg|rejected|approved|reply|ticket-status|notice)-[^\s]+$/.test(k))) {
      return NextResponse.json({ success: false, error: 'قائمة الإشعارات غير صالحة' }, { status: 400 });
    }
    const eventKeys = [...new Set<string>(input)];
    // نحفظ أول قراءة فقط، حتى عند تكرار الطلب من جهاز آخر.
    await prisma.customerNotificationRead.createMany({
      data: eventKeys.map(eventKey => ({ userId: user.id, eventKey })),
      skipDuplicates: true,
    });

    return NextResponse.json({ success: true, marked: eventKeys.length });
  } catch (error) {
    console.error('Mark notifications read error:', error);
    return NextResponse.json({ success: false, error: 'تعذر حفظ حالة القراءة' }, { status: 500 });
  }
}

// GET - Poll for customer notification events since a timestamp
export async function GET(request: NextRequest) {
  try {
    return await notificationFeed(request);
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر تحميل الإشعارات' }, { status: 500 });
  }
}

async function notificationFeed(request: NextRequest) {
  const user = await verifyCustomerToken(request);
  if (!user) {
    return NextResponse.json({ success: false, error: 'يلزم تسجيل الدخول' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const sinceParam = searchParams.get('since');
  const since = sinceParam ? new Date(sinceParam) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); // default last 30 days

  if (!Number.isFinite(since.getTime())) {
    return NextResponse.json({ success: false, error: 'تاريخ البداية غير صالح' }, { status: 400 });
  }
  const events: Array<{
    id: string;
    type: string;
    title: string;
    message: string;
    timestamp: string;
  }> = [];

  // 1. Recently paid invoices (payment-success)
  const [paidInvoices, rejectedPayments, approvedPayments, recentReplies, resolvedTickets, notices] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        userId: user.id,
        status: 'PAID',
        paidAt: { gte: since },
      },
      select: {
        id: true,
        invoiceNumber: true,
        amount: true,
        paidAt: true,
        invoiceType: true,
        additionalFees: true,
      },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      take: 10,
    }),
    prisma.manualPayment.findMany({
      where: {
        userId: user.id, invoice: { userId: user.id },
        status: 'REJECTED',
        approvedAt: { gte: since },
      },
      select: {
        id: true, approvedAt: true, rejectionReason: true,
        invoice: { select: { invoiceNumber: true } },
      },
      orderBy: [{ approvedAt: 'desc' }, { id: 'desc' }],
      take: 10,
    }),
    prisma.manualPayment.findMany({
      where: {
        userId: user.id, invoice: { userId: user.id },
        status: 'APPROVED',
        approvedAt: { gte: since },
      },
      select: {
        id: true, approvedAt: true,
        invoice: { select: { invoiceNumber: true, amount: true } },
      },
      orderBy: [{ approvedAt: 'desc' }, { id: 'desc' }],
      take: 10,
    }),
    prisma.ticketMessage.findMany({
      where: {
        senderType: { in: ['ADMIN', 'TECHNICIAN', 'STAFF'] },
        isInternal: false,
        createdAt: { gte: since },
        ticket: { customerId: user.id },
      },
      select: {
        id: true, senderName: true, createdAt: true,
        ticket: { select: { ticketNumber: true, subject: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 10,
    }),
    prisma.ticket.findMany({
      where: {
        customerId: user.id,
        status: { in: ['RESOLVED', 'CLOSED'] },
        resolvedAt: { gte: since },
      },
      select: { id: true, ticketNumber: true, subject: true, status: true, resolvedAt: true },
      orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
      take: 10,
    }),
    prisma.customerAppNotice.findMany({
      where: { userId: user.id, createdAt: { gte: since } },
      select: { id: true, title: true, body: true, createdAt: true, url: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 30,
    }),
  ]);

  for (const inv of paidInvoices) {
    const amt = `${Math.round(Number(inv.amount) || 0).toLocaleString('en-US')} ر.ي`;

    // Detect package change invoices
    let isPackageChange = false;
    let newPackageName = '';
    try {
      const fees = inv.additionalFees as any;
      const item = fees?.items?.[0];
      if (item?.metadata?.type === 'package_change' || item?.metadata?.type === 'package_upgrade') {
        isPackageChange = true;
        newPackageName = item.metadata?.newPackageName || '';
      }
    } catch { /* ignore */ }

    if (isPackageChange) {
      events.push({
        id: `pkg-${inv.id}`,
        type: 'package_changed',
        title: 'تمت ترقية الباقة بنجاح!',
        message: `تم تغيير باقة الإنترنت الخاصة بك إلى ${newPackageName}. تم تأكيد الفاتورة ${inv.invoiceNumber} بقيمة ${amt}.`,
        timestamp: (inv.paidAt ?? new Date()).toISOString(),
      });
    } else {
      events.push({
        id: `paid-${inv.id}`,
        type: 'payment_success',
        title: 'تم الدفع بنجاح',
        message: `تم تأكيد سداد الفاتورة ${inv.invoiceNumber} بمبلغ ${amt}.`,
        timestamp: (inv.paidAt ?? new Date()).toISOString(),
      });
    }
  }

  // 2. Recently rejected manual payments

  for (const mp of rejectedPayments) {
    events.push({
      id: `rejected-${mp.id}`,
      type: 'payment_rejected',
      title: 'تم رفض الدفعة',
      message: `تم رفض الدفعة للفاتورة ${mp.invoice.invoiceNumber}. السبب: ${mp.rejectionReason || '-'}`,
      timestamp: (mp.approvedAt ?? new Date()).toISOString(),
    });
  }

  // 3. Recently approved manual payments (if not already in paid invoices)

  for (const mp of approvedPayments) {
    // Skip if already in paid invoices list
    const alreadyAdded = paidInvoices.some(
      (inv) => inv.invoiceNumber === mp.invoice.invoiceNumber
    );
    if (!alreadyAdded) {
      const amt = `${Math.round(Number(mp.invoice.amount) || 0).toLocaleString('en-US')} ر.ي`;
      events.push({
        id: `approved-${mp.id}`,
        type: 'payment_success',
        title: 'تم اعتماد الدفعة',
        message: `تمت الموافقة على الدفع اليدوي للفاتورة ${mp.invoice.invoiceNumber} بقيمة ${amt}.`,
        timestamp: (mp.approvedAt ?? new Date()).toISOString(),
      });
    }
  }

  // 4. Admin/staff replies on customer's tickets

  for (const reply of recentReplies) {
    events.push({
      id: `reply-${reply.id}`,
      type: 'ticket_reply',
      title: 'رد جديد على التذكرة',
      message: `يوجد رد جديد من ${reply.senderName} على التذكرة #${reply.ticket.ticketNumber}: "${reply.ticket.subject}"`,
      timestamp: reply.createdAt.toISOString(),
    });
  }

  // 5. Ticket status changes (resolved or closed) for customer's tickets

  for (const tk of resolvedTickets) {
    events.push({
      id: `ticket-status-${tk.id}`,
      type: 'ticket_resolved',
      title: tk.status === 'RESOLVED' ? 'تم حل التذكرة' : 'تم إغلاق التذكرة',
      message:
        tk.status === 'RESOLVED'
          ? `تم حل التذكرة #${tk.ticketNumber} "${tk.subject}".`
          : `تم إغلاق التذكرة #${tk.ticketNumber} "${tk.subject}".`,
      timestamp: (tk.resolvedAt ?? new Date()).toISOString(),
    });
  }

  // 6. Pushes the server stored for this customer (customerAppNotice): new
  // invoice, payment reminder / overdue, isolation, auto-renewal, package
  // change invoice, announcements. These were only shown as a system push, so
  // the bell never listed them. Payment results and ticket updates are skipped
  // because sections 1-5 already list them.

  const derivedTitle = /تم الدفع بنجاح|تم رفض الدفعة|تم اعتماد الدفعة|تم حل التذكرة|تم إغلاق التذكرة|رد جديد على التذكرة/;
  for (const n of notices) {
    // لا نخفي إشعارًا مختلفًا لمجرد أنه يشير إلى صفحة التذاكر.
    if (derivedTitle.test(n.title) && events.some(e =>
      n.title.includes(e.title) && n.body === e.message)) continue;
    events.push({
      id: `notice-${n.id}`,
      type: /(?:تغيير|ترقية) الباقة/.test(n.title) ? 'package_invoice' : 'notice',
      title: n.title.replace(/^[^\p{L}\p{N}]+/u, '').trim() || n.title,
      message: n.body,
      timestamp: n.createdAt.toISOString(),
    });
  }

  // Sort by timestamp descending
  events.sort((a, b) => b.timestamp.localeCompare(a.timestamp) || a.id.localeCompare(b.id));

  const eventKeys = events.map(e => e.id);
  const readRecords = !eventKeys.length ? [] : await prisma.customerNotificationRead.findMany({
    where: {
      userId: user.id,
      eventKey: { in: eventKeys },
    },
    select: { eventKey: true },
  });
  const readSet = new Set(readRecords.map(r => r.eventKey));

  const eventsWithRead = events.map(e => ({
    ...e,
    isRead: readSet.has(e.id),
  }));

  const unreadCount = eventsWithRead.filter(e => !e.isRead).length;

  return NextResponse.json({ success: true, events: eventsWithRead, unreadCount }, { headers: { 'Cache-Control': 'private, no-store' } });
}
