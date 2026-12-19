import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { pushInvoiceCreated } from '@/server/services/notifications/push-templates.service';
import { getRenewalStatus, issueRenewal } from '@/server/finance/renewal-quote';
import { notifyRenewal, renewalResponse } from '@/server/finance/renewal-notifications';

// Existing adminApi.getUserRenewal() reads the same quote before issuing.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requirePermission('customers.edit');
  if (!auth.authorized) return auth.response;
  const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(auth.session));
  if (!scope.allowed) return NextResponse.json({ error: 'ليس لديك صلاحية التجديد' }, { status: 403 });
  const status = await getRenewalStatus((await params).id, scope.where);
  if (!status) return NextResponse.json({ error: 'المشترك غير متاح.' }, { status: 404 });
  const { invoice, canRenew, reason, quote } = status;
  return NextResponse.json({
    success: true, renewal: { canRenew, reason, quote, invoice: invoice && {
      id: invoice.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount, dueDate: invoice.dueDate,
    } },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission('customers.edit');
    if (!auth.authorized) return auth.response;
    const { id: userId } = await params;

    const customerScope = buildPppoeScopeWhere(await resolveSessionOperatorScope(auth.session));
    if (!customerScope.allowed) return NextResponse.json({ error: 'ليس لديك صلاحية التجديد' }, { status: 403 });
    const result = await issueRenewal(userId, { kind: 'admin', where: customerScope.where });
    if (!result.ok) return NextResponse.json(
      { success: false, error: result.error, invoice: result.invoice }, { status: result.code },
    );
    const { invoice, user } = result;
    pushInvoiceCreated(user.id, {
      invoiceNumber: invoice.invoiceNumber, amount: invoice.amount, dueDate: invoice.dueDate,
    });
    await notifyRenewal(result);
    return NextResponse.json(renewalResponse(result));
  } catch (error) {
    console.error('Admin renewal error', error);
    return NextResponse.json({ success: false, error: 'تعذر إصدار فاتورة التجديد.' }, { status: 500 });
  }
}
