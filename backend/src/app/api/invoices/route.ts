import { invoiceRemainder, listWindow } from '@/server/services/billing/list-window';
import { settleInvoice, SettlementConflict } from '@/server/finance/settle-invoice';
import { collectorInvoiceInfo, pendingCollectorTransfers } from '@/server/services/payment/collector-payment.service';
import { getCollectorScope, inScope } from '@/server/auth/collector-scope';
import { NextRequest, NextResponse } from 'next/server';
import { installerTotals } from '@/server/services/billing/installer-totals';
import { buildInvoiceListWhere } from '@/server/services/billing/invoice-filter.service';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, type OperatorScope } from '@/server/auth/tenant-scope';
import { pushInvoiceCreated } from '@/server/services/notifications/push-templates.service';
import { randomBytes } from 'crypto';
import { generateInvoiceNumber } from '@/server/services/billing/invoice.service';
import { nowWIB } from '@/lib/timezone';
import { ok, created, badRequest, notFound, serverError } from '@/lib/api-response';
import { notifyCollector, fmtRupiah } from '@/server/services/collector-notification.service';
function canAccessInvoiceUser(
  scope: OperatorScope,
  user: { routerId?: string | null; areaId?: string | null } | null | undefined,
): boolean {
  return canAccessPppoeRecord(scope, user);
}

// Generate secure random token for payment link
function generatePaymentToken(): string {
  return randomBytes(32).toString('hex');
}

// Old web and mobile clients still send both ?id and ?ids. Every invoice
// in this schema is issued (there is no DRAFT status). Never infer a draft
// from PENDING, a missing payment link or a missing payment row.
export async function DELETE(_request: NextRequest) {
  const authCheck = await requirePermission('invoices.delete');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
  return NextResponse.json({
    success: false, deletedCount: 0,
    error: 'لا يمكن حذف الفواتير الصادرة أو سجل مدفوعاتها. لم تُحذف أي فاتورة. راجع الحسابات لتصحيح السداد.',
  }, { status: 409 });
}

// GET - List invoices with filters
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('invoices.view');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) return NextResponse.json({ error: 'ليس لديك صلاحية عرض الفواتير.' }, { status: 403 });
  try {
    const { searchParams } = new URL(request.url);
    const pppoeScope = buildPppoeScopeWhere(operatorScope, searchParams.get('routerId'));
    if (!pppoeScope.allowed) return NextResponse.json({ error: 'ليس لديك صلاحية عرض فواتير هذه الشبكة.' }, { status: 403 });
    const scopeConstraint = Object.keys(pppoeScope.where).length > 0 ? { user: pppoeScope.where as any } : {};

    const window = listWindow(searchParams);
    if (!window.ok) return NextResponse.json({ error: window.error }, { status: 400 });
    const { page, limit, skip, at, after } = window;
    // groupBy=installer: sort by the customer's installer and return a
    // per-installer summary computed with the same filters as the list.
    const groupByInstaller = searchParams.get('groupBy') === 'installer';

    // Same filters as the export (status, month, search, customer, installer) + strict OperatorScope
    const baseWhere = buildInvoiceListWhere(searchParams, at);
    const cutoff = { createdAt: { lte: at } };
    const where = { AND: [baseWhere, scopeConstraint, cutoff] };
    let remainder: ReturnType<typeof invoiceRemainder> | undefined;
    if (window.continuing) {
      // New issues are outside this traversal. Never quietly shift an unpaid
      // result set when a pre-existing invoice was paid between two requests.
      const changed = await prisma.invoice.findFirst({
        where: { AND: [scopeConstraint, cutoff, { updatedAt: { gt: at } }] }, select: { id: true },
      });
      const conflict = () => NextResponse.json({ error: 'تغيّرت الفواتير. أعد تحميل القائمة.' }, { status: 409 });
      if (changed) return conflict();
      if (after) {
        const anchor = await prisma.invoice.findFirst({
          where: { AND: [where, { id: after }] },
          select: { id: true, createdAt: true, user: { select: { installer: { select: { name: true } } } } },
        });
        if (!anchor) return conflict();
        remainder = invoiceRemainder(anchor, groupByInstaller ? anchor.user?.installer?.name ?? null : undefined);
      }
    }
    const tabFilters = new URLSearchParams(searchParams);
    tabFilters.delete('status');
    const installerSummary = groupByInstaller ? await installerTotals(pppoeScope, baseWhere, where, at) : undefined;

    // Reuse the status totals when the list and tabs have identical date semantics.
    const selected = searchParams.get('status');
    const sameTab = !selected || selected === 'all';
    const [invoices, distinctTotal, groups] = await Promise.all([
      prisma.invoice.findMany({
        where: remainder ? { AND: [where, remainder] } : where,
        omit: { collectorProof: true },
        include: {
          user: {
            select: {
              customerId: true,  // ID Pelanggan
              name: true,
              phone: true,
              email: true,
              username: true,
              profile: {
                select: {
                  name: true,
                },
              },
              area: {  // Area pelanggan
                select: {
                  id: true,
                  name: true,
                },
              },
              installer: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: installerSummary && installerSummary.length > 1
          ? [{ user: { installer: { name: 'asc' } } }, { createdAt: 'desc' }, { id: 'desc' }]
          : [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: remainder ? 0 : skip,
        take: limit,
      }),
      sameTab ? null : prisma.invoice.count({ where }),
      prisma.invoice.groupBy({
        by: ['status'],
        where: { AND: [scopeConstraint, cutoff, buildInvoiceListWhere(tabFilters, at)] },
        _sum: { amount: true }, _count: { _all: true },
      }),
    ]);
    const total = distinctTotal ?? groups.reduce((sum, group) => sum + group._count._all, 0);
    const totalPages = Math.ceil(total / limit) || 1;

    const stats = { total: 0, unpaid: 0, paid: 0, pending: 0, overdue: 0, totalUnpaidAmount: 0, totalPaidAmount: 0 };
    for (const group of groups) {
      const count = group._count._all;
      stats.total += count;
      if (group.status === 'PAID') {
        stats.paid += count;
        stats.totalPaidAmount += group._sum.amount ?? 0;
      } else if (group.status === 'PENDING' || group.status === 'OVERDUE') {
        stats.unpaid += count;
        stats.totalUnpaidAmount += group._sum.amount ?? 0;
        if (group.status === 'OVERDUE') stats.overdue += count;
        else stats.pending += count;
      }
    }

    // Batch payment review and activation states for the visible page only.
    const paidIds = invoices.filter(i => i.status === 'PAID').map(i => i.id);
    const [activations, pendingTransfers] = await Promise.all([
      paidIds.length ? prisma.externalTask.findMany({
        where: { entityType: 'invoice', entityId: { in: paidIds }, operation: 'payment_activate' },
        select: { entityId: true, status: true },
      }) : [],
      pendingCollectorTransfers(invoices),
    ]);
    const byInvoice = new Map(activations.map(row => [row.entityId, row.status]));
    return ok({
      invoices: invoices.map(row => ({
        ...row, ...collectorInvoiceInfo(row), activationStatus: byInvoice.get(row.id) ?? null,
        transferPending: pendingTransfers.has(row.id),
      })),
      total,
      canReviewCashTopup: operatorScope.isGlobal,
      totalPages,
      snapshot: at.toISOString(),
      nextCursor: page < totalPages ? invoices.at(-1)?.id ?? null : null,
      page,
      limit,
      ...(installerSummary ? { installerSummary } : {}),
      stats,
    });
  } catch {
    console.error('Get invoices error:');
    return serverError('Failed to fetch invoices');
  }
}

// POST - Create invoice manually
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('invoices.create');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) return NextResponse.json({ error: 'ليس لديك صلاحية إنشاء الفواتير.' }, { status: 403 });
  try {
    const body = await request.json();
    const { userId, amount, dueDate, notes: _notes } = body;

    if (!userId || !amount) return badRequest('User ID and amount are required');

    // Verify user exists
    const user = await prisma.pppoeUser.findUnique({
      where: { id: userId },
      include: { profile: true },
    });

    if (!user) return notFound('User');
    if (!canAccessInvoiceUser(operatorScope, user)) {
      return NextResponse.json({ error: 'ليس لديك صلاحية إنشاء فاتورة لمشترك خارج نطاق صلاحياتك.' }, { status: 403 });
    }

    const now = nowWIB();
    const invoiceNumber = generateInvoiceNumber();

    // Calculate due date (default 7 days from now)
    const calculatedDueDate = dueDate
      ? new Date(dueDate)
      : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    // Get company base URL for payment link
    // Priority: company.baseUrl → request Host header → env → localhost
    const company = await prisma.company.findFirst();
    const forwardedProto = request.headers.get('x-forwarded-proto') || 'http';
    const forwardedHost = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
    const inferredBase = forwardedHost ? `${forwardedProto}://${forwardedHost}` : '';
    const baseUrl = (company?.baseUrl && !company.baseUrl.includes('localhost'))
      ? company.baseUrl
      : (inferredBase && !inferredBase.includes('localhost'))
        ? inferredBase
        : company?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

    // Generate payment token and link
    const paymentToken = generatePaymentToken();
    const paymentLink = `${baseUrl}/pay/${paymentToken}`;

    const invoice = await prisma.invoice.create({
      data: {
        issuedProfileId: user.profile?.id,
        issuedProfileName: user.profile?.name,
        issuedProfilePrice: user.snapshotMonthlyPrice,
        id: crypto.randomUUID(),
        invoiceNumber,
        userId,
        customerName: user.name,
        customerPhone: user.phone,
        customerUsername: user.username,
        amount,
        baseAmount: amount,
        dueDate: calculatedDueDate,
        status: 'PENDING',
        paymentToken,
        paymentLink,
      },
      include: {
        user: {
          select: {
            name: true,
            phone: true,
            email: true,
          },
        },
      },
    });

    pushInvoiceCreated(userId, { invoiceNumber, amount, dueDate: calculatedDueDate });

    return created({ invoice });
  } catch {
    console.error('Create invoice error:');
    return serverError('Failed to create invoice');
  }
}

// The general invoice page records cash only. Transfer confirmations go through review.
export async function PUT(request: NextRequest) {
  const auth = await requirePermission('invoices.edit');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  if (scope.isDenied) return NextResponse.json({ error: 'ليس لديك صلاحية تعديل الفواتير.' }, { status: 403 });
  try {
    const { id, status, paidAt, collectorId, paymentMethod, expectedAmount, expectedUpdatedAt } = await request.json();
    if (typeof id !== 'string' || !id.trim() || (collectorId != null && (typeof collectorId !== 'string' || !collectorId.trim()))) {
      return badRequest('رقم الفاتورة أو المحصّل غير صالح.');
    }
    if (status !== 'PAID' || (paymentMethod !== undefined && paymentMethod !== 'cash')) {
      return badRequest('هذا الإجراء لاستلام النقد. اعتمد التحويل من شاشة مراجعة الإثباتات.');
    }
    const date = paidAt === undefined ? new Date() : new Date(paidAt);
    if ((paidAt !== undefined && typeof paidAt !== 'string') || !Number.isFinite(date.getTime()) ||
        date.getTime() > Date.now() || (expectedAmount !== undefined && !Number.isSafeInteger(expectedAmount))) {
      return badRequest('راجع المبلغ وتاريخ السداد.');
    }
    const collector = collectorId ? await prisma.adminUser.findFirst({
      where: { id: collectorId, role: 'COLLECTOR', isActive: true }, select: { id: true },
    }) : null;
    if (collectorId && !collector) return badRequest('المحصّل غير متاح.');
    const assignment = collector ? await getCollectorScope(collector.id) : null;
    const result = await prisma.$transaction(tx => settleInvoice(tx, {
      invoiceId: id, method: 'cash', paymentMethod: 'cash', paidAt: date, actorId: auth.userId,
      expectedAmount, expectedUpdatedAt: expectedUpdatedAt === undefined ? undefined : new Date(expectedUpdatedAt),
      paidById: collector?.id, notes: 'سداد نقدي من شاشة الفواتير',
      canAccess: u => canAccessInvoiceUser(scope, u) && (!collector || inScope(assignment, u)),
    }), { timeout: 15000 });
    const { invoice, user } = result;
    if (result.state === 'settled') {
      try {
        if (collector) await notifyCollector(collector.id, {
          type: 'payment_assigned', title: 'تم تسجيل الدفعة على حسابك',
          message: (invoice.customerName || user.name) + ' · ' + invoice.invoiceNumber + ' · ' + fmtRupiah(invoice.amount),
          link: '/collector/settlements',
        });
        const { notifyCollectorsCustomerPaid } = await import('@/server/services/collector-notification.service');
        await notifyCollectorsCustomerPaid({ userId: user.id, invoiceNumber: invoice.invoiceNumber,
          amount: invoice.amount, excludeCollectorId: collector?.id ?? null });
      } catch { console.warn('[Invoices] تعذّر إشعار المحصّل بعد الحفظ'); }
    }
    return ok({ invoice, state: result.state, kind: result.kind,
      activationPending: result.state === 'settled' ? result.wasDisabled || result.kind === 'PACKAGE' : undefined });
  } catch (error) {
    if (error instanceof SettlementConflict) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError('تعذّرت التسوية. حدّث حالة الفاتورة قبل المحاولة مجددًا.');
  }
}
