import { NextRequest } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { notFound, ok, serverError } from '@/lib/api-response';
import { unpaid } from '@/server/services/subscriber-register';

const fields = {
  id: true, invoiceNumber: true, amount: true, status: true, dueDate: true, createdAt: true,
  paidAt: true, paymentToken: true, paymentLink: true, invoiceType: true, updatedAt: true, userId: true,
  baseAmount: true, customerName: true, customerPhone: true, customerUsername: true, customerEmail: true,
} as const;

/** The history preview is bounded. All outstanding bills contribute to the
 * debt, including invoices older than the newest twenty paid items. */
export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requirePermission('invoices.view');
  if (!auth.authorized) return auth.response;
  const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(auth.session));
  if (!scope.allowed) return notFound('User');
  const { id } = await context.params;
  const where = { userId: id, user: scope.where };
  const outstanding = { ...where, ...unpaid };
  try {
    const [user, invoices, total, debt, oldestUnpaid] = await prisma.$transaction([
      prisma.pppoeUser.findFirst({ where: { id, AND: [scope.where] }, select: { id: true } }),
      prisma.invoice.findMany({
        where, select: fields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20,
      }),
      prisma.invoice.count({ where }),
      prisma.invoice.aggregate({ where: outstanding, _sum: { amount: true }, _count: { _all: true } }),
      prisma.invoice.findFirst({
        where: outstanding, select: fields, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
    ], { isolationLevel: 'RepeatableRead' });
    if (!user) return notFound('User');
    return ok({ invoices, total, unpaidCount: debt._count._all, unpaidAmount: debt._sum.amount ?? 0, oldestUnpaid });
  } catch (error) {
    console.error('[PPPoE billing] GET error:', error);
    return serverError('تعذّر تحميل فواتير المشترك.');
  }
}
