import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { getCollectorScope, scopeWhere } from '@/server/auth/collector-scope';
import { verifyCollector } from '@/server/auth/collector-auth';
import { dayStamp, validSettlementCalendarDay, readSettlementDay } from '@/server/collector-settlement-dates';

const noStore = { 'Cache-Control': 'private, no-store' };
import { startOfDayWIBtoUTC, endOfDayWIBtoUTC, refreshTimezoneFromDB, todayWIBStr } from '@/lib/timezone';

export async function GET(req: NextRequest) {
  const collector = await verifyCollector(req);
  if (!collector) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore });
  }

  const { searchParams } = new URL(req.url);
  const requested = readSettlementDay(searchParams);
  if (!requested.ok) return NextResponse.json({ error: 'تاريخ التسوية غير صالح' }, { status: 400, headers: noStore });

  try {
    await refreshTimezoneFromDB();
    // Resolve the omitted day only after loading the company's timezone.
    const date = requested.day ?? todayWIBStr();
    if (!validSettlementCalendarDay(date)) return NextResponse.json({ error: 'تعذر تحديد تاريخ التسوية' }, { status: 503, headers: noStore });
    // Company-time day, the same boundaries the admin's Setoran Kolektor uses.
    const startDate = startOfDayWIBtoUTC(date);
    const endDate = endOfDayWIBtoUTC(date);

    const invoices = await prisma.invoice.findMany({
      where: {
        paidById: collector.id,
        status: 'PAID',
        paidAt: { gte: startDate, lte: endDate },
      },
      select: {
        id: true,
        invoiceNumber: true,
        amount: true,
        paymentMethod: true,
        paidAt: true, settlementConfirmedAt: true, settlementConfirmedById: true,
        customerName: true,
        customerUsername: true,
        collectorProof: true,
        userId: true,
      },
      orderBy: { paidAt: 'desc' },
    });

    const totalAmount = invoices.reduce((s, i) => s + i.amount, 0);
    const cashAmount = invoices.filter(i => !i.paymentMethod || i.paymentMethod === 'cash').reduce((s, i) => s + i.amount, 0);
    const transferAmount = invoices.filter(i => i.paymentMethod && i.paymentMethod !== 'cash' && i.paymentMethod !== 'discount').reduce((s, i) => s + i.amount, 0);
    const discountAmount = invoices.filter(i => i.paymentMethod === 'discount').reduce((s, i) => s + i.amount, 0);

    const legacy = await prisma.collectorSettlementConfirmation.findUnique({
      where: {
        collectorId_date: { collectorId: collector.id, date },
      },
      select: {
        confirmedBy: true,
        confirmedAt: true,
      },
    });

    const confirmation = dayStamp(invoices, legacy);
    let confirmedByName = null;
    if (confirmation) {
      const admin = await prisma.adminUser.findUnique({
        where: { id: confirmation.confirmedBy },
        select: { name: true },
      });
      confirmedByName = admin?.name || 'Admin';
    }

    const proofInvoiceIds = invoices.filter(i => i.paymentMethod === 'transfer').map(i => i.id);
    let proofMap = new Map<string, { status: string; rejectReason: string | null }>();
    if (proofInvoiceIds.length > 0) {
      const proofs = await prisma.paymentProof.findMany({
        where: { collectorId: collector.id, invoiceId: { in: proofInvoiceIds } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], // latest decision wins per invoice
        select: { invoiceId: true, status: true, rejectReason: true },
      });
      proofMap = new Map(proofs.map(p => [p.invoiceId, { status: p.status, rejectReason: p.rejectReason }]));
    }

    const userIds = [...new Set(invoices.map(i => i.userId).filter(Boolean))] as string[];
    // Retain a collector's own financial history without disclosing details
    // of customers who have since moved to another area or router.
    const scope = await getCollectorScope(collector.id);
    const users = !scope ? [] : await prisma.pppoeUser.findMany({
      where: { id: { in: userIds }, ...scopeWhere(scope) },
      select: {
        id: true,
        customerId: true,
        phone: true,
        address: true,
        profile: { select: { name: true, price: true } },
        area: { select: { name: true } },
      },
    });
    const userMap = new Map(users.map(u => [u.id, u]));

    return NextResponse.json({
      date,
      summary: {
        invoice_count: invoices.length,
        total_amount: totalAmount,
        cash_amount: cashAmount,
        transfer_amount: transferAmount,
        discount_amount: discountAmount,
      },
      invoices: invoices.map(i => {
        const proof = proofMap.get(i.id);
        const u = i.userId ? userMap.get(i.userId) : null;
        return {
          id: i.id,
          invoiceNumber: i.invoiceNumber,
          amount: i.amount,
          paymentMethod: i.paymentMethod,
          paidAt: i.paidAt,
          customerName: u ? i.customerName : null,
          customerUsername: u ? i.customerUsername : null,
          customerId: u?.customerId || '',
          phone: u?.phone || '',
          profileName: u?.profile?.name || '',
          areaName: u?.area?.name || '',
          address: u?.address || '',
          has_proof: !!u && !!i.collectorProof,
          proof_status: proof?.status || null,
          proof_reject_reason: u ? proof?.rejectReason || null : null,
        };
      }),
      confirmation: confirmation
        ? { confirmed_by: confirmedByName, confirmed_at: confirmation.confirmedAt }
        : null,
    }, { headers: noStore });
  } catch (error) {
    console.error('My settlements error:', error);
    return NextResponse.json({ error: 'تعذر تحميل التسوية اليومية' }, { status: 500, headers: noStore });
  }
}
