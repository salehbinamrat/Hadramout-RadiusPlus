import { listWindow } from '@/server/services/billing/list-window';
import { NextRequest, NextResponse } from 'next/server';
import { issuedPackageName, invoiceItemDescription } from '@/server/finance/invoice-profile';
import { prisma } from '@/server/db/client';
import { generateExcelBuffer, formatCurrencyExport, formatDateExport, generateInvoicePDF } from '@/lib/utils/export';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { getCurrentTimezone } from '@/lib/timezone';
import type { Prisma } from '@prisma/client';
import { buildInvoiceListWhere } from '@/server/services/billing/invoice-filter.service';
import { installerLabel } from '@/server/services/installer.service';
import { formatInTimeZone } from 'date-fns-tz';

export async function GET(req: NextRequest) {
  // Any signed-in admin could export before; now the same permission as the list.
  const auth = await requirePermission('invoices.view');
  if (!auth.authorized) {
    return auth.response;
  }
  const operatorScope = await resolveSessionOperatorScope(auth.session);
  if (operatorScope.isDenied) {
    return NextResponse.json({ error: 'ليس لديك صلاحية تصدير الفواتير.' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
    const window = listWindow(searchParams);
    if (!window.ok) return NextResponse.json({ error: window.error }, { status: 400 });
  const format = searchParams.get('format') || 'excel';
  const invoiceIds = searchParams.get('ids'); // comma-separated IDs for batch export

  try {
    // Build query filters
    // Same filters as the Tagihan list (status, month, search, installer, …),
    // so the file holds exactly what the screen shows.
    const pppoeScope = buildPppoeScopeWhere(operatorScope, searchParams.get('routerId'));
    if (!pppoeScope.allowed) {
      return NextResponse.json({ error: 'ليس لديك صلاحية تصدير فواتير هذه الشبكة.' }, { status: 403 });
    }
    const baseWhere: Prisma.invoiceWhereInput = invoiceIds
      ? { id: { in: invoiceIds.split(',') } }
      : buildInvoiceListWhere(searchParams);
    const scopeConstraint: Prisma.invoiceWhereInput =
      Object.keys(pppoeScope.where).length > 0 ? { user: pppoeScope.where as any } : {};
    const where: Prisma.invoiceWhereInput =
      Object.keys(scopeConstraint).length > 0 ? { AND: [baseWhere, scopeConstraint] } : baseWhere;
    const groupByInstaller = searchParams.get('groupBy') === 'installer';

    const invoices = await prisma.invoice.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            username: true,
            installer: { select: { name: true } }
          }
        }
      },
      orderBy: groupByInstaller
        ? [{ user: { installer: { name: 'asc' } } }, { createdAt: 'desc' }]
        : { createdAt: 'desc' }
    });

    const stats = {
      total: invoices.length,
      pending: invoices.filter(i => i.status === 'PENDING').length,
      paid: invoices.filter(i => i.status === 'PAID').length,
      overdue: invoices.filter(i => i.status === 'OVERDUE').length,
      totalAmount: invoices.reduce((sum, i) => sum + i.amount, 0),
      totalPaid: invoices.filter(i => i.status === 'PAID').reduce((sum, i) => sum + i.amount, 0),
      totalUnpaid: invoices.filter(i => i.status === 'PENDING' || i.status === 'OVERDUE').reduce((sum, i) => sum + i.amount, 0)
    };

    if (format === 'pdf') {
      // Generate PDF data for client-side rendering
      const headers = ['No', 'Invoice #', 'Customer', 'Package', 'فنّي التركيب', 'Amount', 'Status', 'Due Date', 'Paid At'];
      const rows = invoices.map((inv, idx) => [
        idx + 1,
        inv.invoiceNumber,
        inv.customerName || inv.user?.name || 'Deleted',
        issuedPackageName(inv),
        installerLabel(inv.user?.installer),
        formatCurrencyExport(inv.amount),
        inv.status === 'PAID' ? 'مدفوع' : inv.status === 'PENDING' ? 'معلّقة' : inv.status === 'OVERDUE' ? 'متأخرة' : 'ملغى',
        formatDateExport(inv.dueDate),
        inv.paidAt ? formatDateExport(inv.paidAt) : '-'
      ]);

      const summary = [
        { label: 'Total Invoice', value: stats.total.toString() },
        { label: 'مدفوع', value: `${stats.paid} (${formatCurrencyExport(stats.totalPaid)})` },
        { label: 'غير مدفوع', value: `${stats.pending + stats.overdue} (${formatCurrencyExport(stats.totalUnpaid)})` }
      ];

      return NextResponse.json({
        pdfData: {
          title: 'كشف الفواتير - حضرموت رايدوس',
          headers,
          rows,
          summary,
          generatedAt: formatInTimeZone(new Date(), getCurrentTimezone(), 'dd MMM yyyy HH:mm')
        }
      });
    }

    // Single invoice PDF export
    if (format === 'invoice-pdf' && invoiceIds) {
      const invoiceId = invoiceIds.split(',')[0];
      const invoice = invoices.find(i => i.id === invoiceId);
      
      if (!invoice) {
        return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
      }

      const company = await prisma.company.findFirst();

      const pdfBuffer = generateInvoicePDF({
        invoiceNumber: invoice.invoiceNumber,
        customerName: invoice.customerName || invoice.user?.name || 'Unknown',
        customerAddress: invoice.user?.email || '',
        customerPhone: invoice.customerPhone || invoice.user?.phone || '',
        items: [
          { 
            description: invoiceItemDescription(invoice),
            amount: invoice.amount
          }
        ],
        subtotal: invoice.amount,
        total: invoice.amount,
        dueDate: invoice.dueDate,
        status: invoice.status,
        companyInfo: {
          name: company?.name || 'حضرموت رايدوس',
          address: company?.address || undefined,
          phone: company?.phone || undefined,
          email: company?.email || undefined
        }
      });

      return new NextResponse(Buffer.from(pdfBuffer), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="Invoice-${invoice.invoiceNumber}.pdf"`
        }
      });
    }

    // Excel export
    const columns = [
      { key: 'no', header: 'No', width: 6 },
      { key: 'invoiceNumber', header: 'Invoice #', width: 20 },
      { key: 'customerName', header: 'Customer', width: 25 },
      { key: 'customerPhone', header: 'الهاتف', width: 15 },
      { key: 'username', header: 'Username', width: 18 },
      { key: 'package', header: 'Package', width: 15 },
      { key: 'installer', header: 'فنّي التركيب', width: 20 },
      { key: 'amount', header: 'المبلغ', width: 15 },
      { key: 'status', header: 'Status', width: 12 },
      { key: 'dueDate', header: 'Due Date', width: 15 },
      { key: 'paidAt', header: 'Paid At', width: 15 },
      { key: 'createdAt', header: 'Created', width: 15 }
    ];

    const data = invoices.map((inv, idx) => ({
      no: idx + 1,
      invoiceNumber: inv.invoiceNumber,
      customerName: inv.customerName || inv.user?.name || 'Deleted',
      customerPhone: inv.customerPhone || inv.user?.phone || '',
      username: inv.customerUsername || inv.user?.username || '',
      package: issuedPackageName(inv),
      installer: installerLabel(inv.user?.installer),
      amount: inv.amount,
      status: inv.status === 'PAID' ? 'مدفوع' : inv.status === 'PENDING' ? 'معلّقة' : inv.status === 'OVERDUE' ? 'متأخرة' : 'ملغى',
      dueDate: formatDateExport(inv.dueDate),
      paidAt: inv.paidAt ? formatDateExport(inv.paidAt) : '',
      createdAt: formatDateExport(inv.createdAt)
    }));

    const excelBuffer = await generateExcelBuffer(data, columns, 'Invoices');

    const filename = `Invoices-${new Date().toISOString().split('T')[0]}.xlsx`;
    
    return new NextResponse(Buffer.from(excelBuffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`
      }
    });

  } catch (error) {
    console.error('Export error:', error);
    return NextResponse.json({ error: 'Export failed' }, { status: 500 });
  }
}
