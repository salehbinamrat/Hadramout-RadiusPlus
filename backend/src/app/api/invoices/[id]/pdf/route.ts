import { NextRequest, NextResponse } from 'next/server';
import { splitInvoiceTax } from '@/lib/regulatory/levy';
import { invoiceItemDescription } from '@/server/finance/invoice-profile';
import { prisma } from '@/server/db/client';
import { formatCurrencyExport, formatDateExport } from '@/lib/utils/export';
import { requirePermission } from '@/server/middleware/api-auth';
import { verifyCollector } from '@/server/auth/collector-auth';
import { getCollectorScope, inScope } from '@/server/auth/collector-scope';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Accept admin (NextAuth), customer (Bearer token), or collector (cookie) auth
  const authCheck = await requirePermission('invoices.view');
  let customerId: string | null = null;
  let collectorId: string | null = null;

  if (!authCheck.authorized) {
    // Try collector cookie auth
    const collector = await verifyCollector(req);
    if (collector) {
      collectorId = collector.id;
    } else {
      // Try customer Bearer token as fallback
      const bearerToken = req.headers.get('authorization')?.replace('Bearer ', '');
      if (bearerToken) {
        const { prisma: db } = await import('@/server/db/client');
        const customerSession = await db.customerSession.findFirst({
          where: { token: bearerToken, verified: true, expiresAt: { gte: new Date() } },
          select: { userId: true },
        });
        if (!customerSession) {
          return NextResponse.json({ success: false, error: 'يتطلب عرض الفاتورة تسجيل الدخول' }, { status: 401 });
        }
        customerId = customerSession.userId;
      } else {
        return authCheck.response;
      }
    }
  }

  try {
    const { id } = await params;
    
    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            username: true,
            address: true,
            customerId: true,
            areaId: true,
            routerId: true,
            area: { select: { name: true } },
          }
        },
        invoiceAddons: { select: { addonName: true, amount: true }, orderBy: { id: 'asc' } },
        payments: { select: { method: true }, take: 1 },
        manualPayments: { select: { id: true, status: true }, where: { status: 'APPROVED' }, take: 1 },
      }
    });

    if (!invoice) {
      return NextResponse.json({ success: false, error: 'الفاتورة غير موجودة' }, { status: 404 });
    }

    // If authenticated as a customer, verify the invoice belongs to them
    if (customerId && invoice.userId !== customerId) {
      return NextResponse.json({ success: false, error: 'لا تملك صلاحية عرض هذه الفاتورة' }, { status: 403 });
    }

    // If authenticated as a collector, the customer must be in their area / routers
    if (collectorId && !inScope(await getCollectorScope(collectorId), invoice.user)) {
      return NextResponse.json({ success: false, error: 'هذا المشترك ليس ضمن منطقتك أو الراوتر المسند إليك' }, { status: 403 });
    }

    const company = await prisma.company.findFirst();

    const bankAccounts = (() => {
      try {
        if (!company?.bankAccounts) return [];
        const raw = company.bankAccounts as any;
        return (Array.isArray(raw) ? raw : JSON.parse(raw)) as Array<{ bankName: string; accountNumber: string; accountName: string }>;
      } catch { return []; }
    })();

    // As in the reports, captured add-ons were billed after tax.
    const { revenue, ppn: taxAmt } = splitInvoiceTax(invoice);
    const addonAmount = Math.min(invoice.amount, Math.max(0, invoice.addonAmount));
    const baseAmt = revenue - addonAmount;
    const taxRateNum = Number(invoice.taxRate ?? 0);
    const addons = invoice.invoiceAddons.reduce((sum, row) => sum + row.amount, 0) === addonAmount
      ? invoice.invoiceAddons
      : [{ addonName: 'خدمات إضافية', amount: addonAmount }];

    // Additional fees
    const additionalFees = (() => {
      try {
        if (!invoice.additionalFees) return [];
        const raw = invoice.additionalFees as any;
        return (Array.isArray(raw) ? raw : JSON.parse(raw)) as Array<{ name: string; amount: number }>;
      } catch { return []; }
    })();

    // Determine how the invoice was paid
    const paidVia: 'gateway' | 'cash' | 'transfer' | 'admin' | null = (() => {
      if (invoice.status !== 'PAID' || !invoice.paidAt) return null;
      if (invoice.paymentMethod === 'cash') return 'cash';
      if (invoice.paymentMethod === 'transfer') return 'transfer';
      if ((invoice as any).payments?.length > 0) return 'gateway';
      if ((invoice as any).manualPayments?.length > 0) return 'transfer';
      return 'admin';
    })();

    // Prepare invoice data for PDF
    const invoiceData = {
      company: {
        name: company?.name || 'حضرموت رايدوس',
        address: company?.address || '',
        phone: company?.phone || '',
        email: company?.email || '',
        logo: company?.logo || null,
        poweredBy: company?.poweredBy || null,
        bankAccounts,
      },
      invoice: {
        number: invoice.invoiceNumber,
        date: formatDateExport(invoice.createdAt, 'long'),
        dueDate: formatDateExport(invoice.dueDate, 'long'),
        status: invoice.status,
        paidAt: invoice.status === 'PAID' && invoice.paidAt ? formatDateExport(invoice.paidAt, 'long') : null
      },
      customer: {
        name: invoice.customerName || invoice.user?.name || 'المشترك',
        phone: invoice.customerPhone || invoice.user?.phone || '',
        email: invoice.user?.email || '',
        username: invoice.customerUsername || invoice.user?.username || '',
        address: invoice.user?.address || '',
        customerId: (invoice.user as any)?.customerId || null,
        area: (invoice.user as any)?.area?.name || null,
      },
      items: [
        {
          description: invoiceItemDescription(invoice),
          quantity: 1,
          price: baseAmt,
          total: baseAmt
        },
        ...(addonAmount ? addons.map(row => ({
          description: row.addonName, quantity: 1, price: row.amount, total: row.amount,
        })) : []),
      ],
      additionalFees: addonAmount ? [] : additionalFees,
      tax: {
        hasTax: taxRateNum > 0,
        baseAmount: baseAmt,
        taxRate: taxRateNum,
        taxAmount: taxAmt,
      },
      subtotal: revenue,
      total: invoice.amount,
      amountFormatted: formatCurrencyExport(invoice.amount),
      paymentLink: ['PENDING', 'OVERDUE'].includes(invoice.status) ? invoice.paymentLink : null,
      paidVia,
    };

    return NextResponse.json({ success: true, data: invoiceData });

  } catch (error) {
    console.error('Invoice PDF error:', error);
    return NextResponse.json({ error: 'تعذّر جلب بيانات الفاتورة' }, { status: 500 });
  }
}
