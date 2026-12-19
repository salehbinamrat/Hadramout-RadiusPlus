import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { AddonConflict, changeSubscriptionAddon } from '@/server/finance/subscription-addons';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';

export const dynamic = 'force-dynamic';

/**
 * GET /api/pppoe/users/[id]/addons
 * List all addons for a pppoeUser, joined with addonType.
 * Returns effective_price = COALESCE(priceOverride, addonType.price).
 * Ordered by startDate DESC.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requirePermission('customers.view');
    if (!authCheck.authorized) return authCheck.response;

    const { id } = await params;

    const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(authCheck.session));
    if (!scope.allowed) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    const user = await prisma.pppoeUser.findFirst({ where: { id, ...scope.where }, select: { id: true } });
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const customerAddons = await prisma.customerAddon.findMany({
      where: { pppoeUserId: id },
      include: { addonType: true },
      orderBy: { startDate: 'desc' },
    });

    const addons = customerAddons.map((ca) => ({
      id: ca.id,
      pppoeUserId: ca.pppoeUserId,
      addonTypeId: ca.addonTypeId,
      priceOverride: ca.priceOverride,
      effective_price: ca.priceOverride !== null ? ca.priceOverride : ca.addonType.price,
      startDate: ca.startDate,
      endDate: ca.endDate,
      notes: ca.notes,
      createdAt: ca.createdAt,
      addonType: {
        id: ca.addonType.id,
        name: ca.addonType.name,
        description: ca.addonType.description,
        price: ca.addonType.price,
        isRecurring: ca.addonType.isRecurring,
        isActive: ca.addonType.isActive,
      },
    }));

    return NextResponse.json({ addons });
  } catch (error: any) {
    console.error('[CustomerAddons GET] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * POST /api/pppoe/users/[id]/addons
 * Assign an addon to a customer.
 * Body: { addonTypeId, priceOverride?, startDate?, notes? }
 * If recurring, update only open MONTHLY and RENEWAL invoices with
 * period >= startDate month: add invoiceAddon record + update invoice.addonAmount + invoice.amount.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requirePermission('customers.edit');
    if (!authCheck.authorized) return authCheck.response;

    const { id } = await params;

    const { addonTypeId, priceOverride, startDate, notes } = await request.json().catch(() => null) ?? {};
    if (typeof addonTypeId !== 'string' || !addonTypeId ||
        (notes != null && (typeof notes !== 'string' || notes.length > 255)) ||
        (startDate != null && typeof startDate !== 'string')) {
      return NextResponse.json({ error: 'راجع نوع الإضافة وتاريخها والملاحظات.' }, { status: 400 });
    }
    const scope = await resolveSessionOperatorScope(authCheck.session);
    if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    const addon = await changeSubscriptionAddon(prisma, scope, {
      action: 'start', userId: id, addonTypeId, priceOverride, date: startDate ? new Date(startDate) : new Date(), notes,
    });
    return NextResponse.json({ addon }, { status: 201 });
  } catch (error) {
    if (error instanceof AddonConflict) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'تعذر حفظ الإضافة والفواتير.' }, { status: 500 });
  }
}
