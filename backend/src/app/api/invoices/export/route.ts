import { invoiceCsvPart, invoiceReportFields, invoiceState } from '@/server/services/billing/invoice-csv';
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
      : buildInvoiceListWhere(searchParams, window.at);
    const scopeConstraint: Prisma.invoiceWhereInput =
      Object.keys(pppoeScope.where).length > 0 ? { user: pppoeScope.where as any } : {};
    const where: Prisma.invoiceWhereInput = {
      AND: [baseWhere, scopeConstraint, ...(format === 'csv-part' || window.continuing ? [{ createdAt: { lte: window.at } }] : [])],
    };
    if (format === 'csv-part') {
      const part = await invoiceCsvPart(where, scopeConstraint, window.at, window.after);
      if (!part) return NextResponse.json({ error: 'تغيّرت الفواتير. ابدأ التصدير من جديد.' }, { status: 409 });
      return NextResponse.json(part, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const groupByInstaller = searchParams.get('groupBy') === 'installer';
    const invoices = await prisma.invoice.findMany({
      where, select: invoiceReportFields, take: 10001,
      orderBy: groupByInstaller
        ? [{ user: { installer: { name: 'asc' } } }, { createdAt: 'desc' }, { id: 'desc' }]
        : [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (invoices.length > 10000) return NextResponse.json({
      error: 'تجاوز التقرير 10,000 فاتورة. استخدم تصدير CSV المجزّأ أو حدّد فترة أقصر.',
    }, { status: 413 });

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
      const headers = ['م', 'رقم الفاتورة', 'المشترك', 'الباقة', 'فنّي التركيب', 'المبلغ', 'الحالة', 'الاستحقاق', 'السداد'];
      const rows = invoices.map((inv, idx) => [
        idx + 1,
        inv.invoiceNumber,
        inv.customerName || inv.user?.name || 'محذوف',
        issuedPackageName(inv),
        installerLabel(inv.user?.installer),
        formatCurrencyExport(inv.amount),
        invoiceState(inv.status),
        formatDateExport(inv.dueDate),
        inv.paidAt ? formatDateExport(inv.paidAt) : '-'
      ]);

      const summary = [
        { label: 'إجمالي الفواتير', value: stats.total.toString() },
        { label: 'مدفوع', value: `${stats.paid} (${formatCurrencyExport(stats.totalPaid)})` },
        { label: 'غير مدفوع', value: `${stats.pending + stats.overdue} (${formatCurrencyExport(stats.totalUnpaid)})` }
      ];

      return NextResponse.json({
        pdfData: {
          title: 'كشف الفواتير - حضرموت راديوس بلس',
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
        return NextResponse.json({ error: 'الفاتورة غير موجودة' }, { status: 404 });
      }

      const company = await prisma.company.findFirst();

      const pdfBuffer = generateInvoicePDF({
        invoiceNumber: invoice.invoiceNumber,
        customerName: invoice.customerName || invoice.user?.name || 'غير معروف',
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
          name: company?.name || 'حضرموت راديوس بلس',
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
      { key: 'no', header: 'م', width: 6 },
      { key: 'invoiceNumber', header: 'رقم الفاتورة', width: 20 },
      { key: 'customerName', header: 'المشترك', width: 25 },
      { key: 'customerPhone', header: 'الهاتف', width: 15 },
      { key: 'username', header: 'اسم المستخدم', width: 18 },
      { key: 'package', header: 'الباقة', width: 15 },
      { key: 'installer', header: 'فنّي التركيب', width: 20 },
      { key: 'amount', header: 'المبلغ', width: 15 },
      { key: 'status', header: 'الحالة', width: 12 },
      { key: 'dueDate', header: 'الاستحقاق', width: 15 },
      { key: 'paidAt', header: 'السداد', width: 15 },
      { key: 'createdAt', header: 'الإنشاء', width: 15 }
    ];

    const data = invoices.map((inv, idx) => ({
      no: idx + 1,
      invoiceNumber: inv.invoiceNumber,
      customerName: inv.customerName || inv.user?.name || 'محذوف',
      customerPhone: inv.customerPhone || inv.user?.phone || '',
      username: inv.customerUsername || inv.user?.username || '',
      package: issuedPackageName(inv),
      installer: installerLabel(inv.user?.installer),
      amount: inv.amount,
      status: invoiceState(inv.status),
      dueDate: formatDateExport(inv.dueDate),
      paidAt: inv.paidAt ? formatDateExport(inv.paidAt) : '',
      createdAt: formatDateExport(inv.createdAt)
    }));

    const excelBuffer = await generateExcelBuffer(data, columns, 'الفواتير');

    const filename = `Invoices-${new Date().toISOString().split('T')[0]}.xlsx`;
    
    return new NextResponse(Buffer.from(excelBuffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`
      }
    });

  } catch (error) {
    console.error('Export error:', error);
    return NextResponse.json({ error: 'تعذر تصدير الفواتير' }, { status: 500 });
  }
}
