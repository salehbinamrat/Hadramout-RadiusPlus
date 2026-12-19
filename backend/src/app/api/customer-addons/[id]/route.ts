import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { AddonConflict, changeSubscriptionAddon } from '@/server/finance/subscription-addons';
import { prisma } from '@/server/db/client';

export const dynamic = 'force-dynamic';

/**
 * DELETE /api/customer-addons/[id]
 * Stop/remove a customer addon.
 * - Set endDate = now() (soft delete/stop)
 * - If the addon was recurring, remove it from open subscription invoices for current/future periods:
 *   delete invoiceAddon records + subtract from invoice.addonAmount + invoice.amount
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requirePermission('customers.edit');
    if (!authCheck.authorized) return authCheck.response;

    const { id } = await params;

    const scope = await resolveSessionOperatorScope(authCheck.session);
    if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    await changeSubscriptionAddon(prisma, scope, { action: 'stop', assignmentId: id });
    return NextResponse.json({ success: true, message: 'تم إيقاف الإضافة.' });
  } catch (error) {
    if (error instanceof AddonConflict) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'تعذر إيقاف الإضافة. راجع الفواتير.' }, { status: 500 });
  }
}
