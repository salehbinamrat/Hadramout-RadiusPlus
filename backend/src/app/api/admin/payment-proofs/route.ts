import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { submissionId, submissionAction } from '@/server/finance/collector-receipt';
import { collectorInvoiceInfo } from '@/server/services/payment/collector-payment.service';
import { checkAuth } from '@/server/middleware/api-auth';

// GET - list all payment proofs for admin
export async function GET(req: NextRequest) {
  const authCheck = await checkAuth();
  if (!authCheck.authorized) return authCheck.response;

  const scope = await resolveSessionOperatorScope(authCheck.session);
  const userScope = buildPppoeScopeWhere(scope);
  if (!userScope.allowed || !['SUPER_ADMIN', 'FINANCE'].includes(scope.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const rawFilter = searchParams.get('filter') || 'pending';
  const filter = ['pending', 'approved', 'rejected'].includes(rawFilter) ? rawFilter : 'pending';

  try {
    // payment_proofs has no Prisma relation to invoices. Resolve authorized
    // invoice IDs before loading any image data for a scoped reviewer.
    const rows = scope.isGlobal ? [] : await prisma.paymentProof.findMany({
      where: { status: filter }, select: { invoiceId: true },
    });
    const allowed = scope.isGlobal ? null : await prisma.invoice.findMany({
      where: { id: { in: rows.map(row => row.invoiceId) }, user: userScope.where }, select: { id: true },
    });
    const proofs = await prisma.paymentProof.findMany({
      where: { status: filter, ...(allowed ? { invoiceId: { in: allowed.map(row => row.id) } } : {}) },
      select: {
        id: true,
        invoiceId: true,
        username: true,
        amount: true,
        proofImage: true,
        status: true,
        rejectReason: true,
        reviewedAt: true,
        reviewedById: true,
        collectorId: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    const invoiceIds = proofs.map(p => p.invoiceId);
    const invoices = await prisma.invoice.findMany({
      where: { id: { in: invoiceIds } },
      select: { id: true, invoiceNumber: true, customerName: true, userId: true, status: true, paymentMethod: true, invoiceType: true, additionalFees: true },
    });
    const invoiceMap = new Map(invoices.map(i => [i.id, i]));

    const userIds = invoices.map(i => i.userId).filter(Boolean) as string[];
    const users = await prisma.pppoeUser.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true, phone: true },
    });
    const userMap = new Map(users.map(u => [u.id, u]));

    const submitted = filter !== 'pending' ? [] : await prisma.activityLog.findMany({
      where: { action: submissionAction, id: { in: proofs.map(p => submissionId(p.id)) } },
      select: { id: true },
    });
    const submissions = new Set(submitted.map(log => log.id));
    const collectorIds = proofs.flatMap(p => [p.collectorId, p.reviewedById]).filter(Boolean) as string[];
    const collectors = await prisma.adminUser.findMany({
      where: { id: { in: collectorIds } },
      select: { id: true, name: true, username: true },
    });
    const collectorMap = new Map(collectors.map(c => [c.id, c]));

    return NextResponse.json({
      proofs: proofs.map(p => {
        const inv = invoiceMap.get(p.invoiceId);
        const usr = inv?.userId ? userMap.get(inv.userId) : undefined;
        const col = p.collectorId ? collectorMap.get(p.collectorId) : undefined;
        return {
          id: p.id,
          invoice_id: p.invoiceId,
          invoice_number: inv?.invoiceNumber || '',
          amount: p.amount,
          status: p.status,
          reject_reason: p.rejectReason,
          reviewed_at: p.reviewedAt,
          proof_image: p.proofImage ?? '',
          reviewer: p.reviewedById ? collectorMap.get(p.reviewedById)?.name || p.reviewedById : null,
          collection_label: inv ? collectorInvoiceInfo(inv).collectionLabel : '',
          reconciliation_required: p.status === 'pending' && (
            !inv || !submissions.has(submissionId(p.id)) || (inv.status === 'PAID' && inv.paymentMethod === 'transfer')
          ),
          submitted_at: p.createdAt,
          fullname: inv?.customerName || usr?.name || p.username,
          username: p.username,
          phone: usr?.phone || '',
          collector_name: col?.name || '',
          collector_username: col?.username || '',
        };
      }),
    });
  } catch (error) {
    console.error('Admin payment proofs error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
