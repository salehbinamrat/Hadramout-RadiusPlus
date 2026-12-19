import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { firstOfMonthWIBStr, startOfDayWIBtoUTC, endOfDayWIBtoUTC, nowWIB, formatWIB } from '@/lib/timezone';
import { prisma } from '@/server/db/client';
import {
  installerInvoiceWhere, installerLabel, installerUserWhere, parseInstallerFilter, INSTALLER_UNSET_LABEL,
} from '@/server/services/installer.service';
import { splitInvoiceTax } from '@/lib/regulatory/levy';
import { parseReportPage, readInvoiceReport, readPaymentReport, readCustomerReport } from '@/server/finance/admin-report';
import type { Prisma, invoices_status } from '@prisma/client';

const MAX_PROFILE_AGG_TAKE = 10000;
const MAX_INSTALLER_AGG_TAKE = 15000;

function formatRupiah(amount: number): string {
  return `${amount.toLocaleString('en-US')}`;
}

function formatDate(date: Date | null | undefined): string {
  if (!date) return '-';
  return formatWIB(date, 'dd/MM/yyyy');
}

const INVOICE_TYPE_LABELS: Record<string, string> = {
  MONTHLY: 'شهري',
  INSTALLATION: 'تركيب',
  ADDON: 'إضافي',
  TOPUP: 'شحن رصيد',
  RENEWAL: 'تجديد',
};

const SUBSCRIPTION_TYPE_LABELS: Record<string, string> = {
  POSTPAID: 'آجل',
  PREPAID: 'مسبق الدفع',
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: 'نقداً',
  TRANSFER: 'تحويل بنكي',
  CASHBACK: 'استرداد نقدي',
  EWALLET: 'محفظة إلكترونية',
  VOUCHER: 'كرت',
  AGENT_DEPOSIT: 'رصيد وكيل',
  MANUAL: 'يدوي',
};

function translateInvoiceType(type: string): string {
  return INVOICE_TYPE_LABELS[type] || type;
}

function translateSubscriptionType(type: string): string {
  return SUBSCRIPTION_TYPE_LABELS[type] || type;
}

function translatePaymentMethod(method: string): string {
  return PAYMENT_METHOD_LABELS[method] || method;
}

export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('reports.view');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);

  const reportSlot = workloadGuard.acquire('report_export', operatorScope.userId || 'laporan');
  if (!reportSlot.acquired) {
    return NextResponse.json(
      { error: reportSlot.messageAr },
      { status: 429, headers: { 'Retry-After': String(reportSlot.retryAfterSeconds ?? 4) } },
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || 'invoice'; // invoice | payment | customer | profile | installer
    const page = parseReportPage(searchParams);
    if (!page) return NextResponse.json({ error: 'معطيات صفحة التقرير غير صالحة.' }, { status: 400 });
    const dateFrom = searchParams.get('dateFrom');
    const dateTo = searchParams.get('dateTo');
    const status = searchParams.get('status') || 'all';
    const installerFilter = parseInstallerFilter(searchParams.get('installerId'));
    const invoiceInstaller = installerInvoiceWhere(installerFilter);

    const userRouterScope =
      operatorScope.allowedRouterIds !== null
        ? { routerId: { in: operatorScope.allowedRouterIds } }
        : {};
    const invoiceRouterScope =
      operatorScope.allowedRouterIds !== null
        ? { user: { is: { routerId: { in: operatorScope.allowedRouterIds } } } }
        : {};

    for (const value of [dateFrom, dateTo]) {
      if (!value) continue;
      const date = new Date(value + 'T00:00:00Z');
      if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
        return NextResponse.json({ error: 'تاريخ التقرير غير صالح.' }, { status: 400 });
      }
    }
    const nowLocal = nowWIB();
    const from = startOfDayWIBtoUTC(dateFrom || firstOfMonthWIBStr());
    const to = dateTo ? endOfDayWIBtoUTC(dateTo) : nowLocal;

    if (!Number.isFinite(+from) || !Number.isFinite(+to) || from > to) {
      return NextResponse.json({ error: 'تحقّق من تاريخ بداية التقرير ونهايته.' }, { status: 400 });
    }

    // ── INVOICE REPORT ────────────────────────────────────────────────────
    if (type === 'invoice') {
      const where: Prisma.invoiceWhereInput = {
        createdAt: { gte: from, lte: to },
        AND: [invoiceInstaller, invoiceRouterScope],
      };
      if (status !== 'all') {
        const normalized = status.toUpperCase();
        if (!['PAID', 'PENDING', 'OVERDUE', 'CANCELLED'].includes(normalized)) {
          return NextResponse.json({ error: 'حالة الفاتورة غير صالحة.' }, { status: 400 });
        }
        where.status = normalized as invoices_status;
      }
      const { records: invoices, summary, meta } = await readInvoiceReport(prisma, where, page);

      const rows = invoices.map((inv) => {
        const { revenue, ppn } = splitInvoiceTax(inv);
        return {
          'رقم الفاتورة': inv.invoiceNumber,
          'اسم المشترك': inv.customerName || '-',
          'اسم المستخدم': inv.customerUsername || '-',
          'الهاتف': inv.customerPhone || '-',
          'الفني المركّب': installerLabel(inv.user?.installer),
          'المبلغ': inv.amount,
          'المبلغ (ر.ي)': formatRupiah(inv.amount),
          'صافي الإيراد': revenue,
          'صافي الإيراد (ر.ي)': formatRupiah(revenue),
          'الضريبة': ppn,
          'الضريبة (ر.ي)': formatRupiah(ppn),
          'Status': inv.status,
          'النوع': translateInvoiceType(inv.invoiceType),
          'تاريخ الاستحقاق': formatDate(inv.dueDate),
          'تاريخ السداد': formatDate(inv.paidAt),
          'تاريخ الإنشاء': formatDate(inv.createdAt),
          'ملاحظة': inv.notes || '-',
        };
      });

      return NextResponse.json({ success: true, rows, summary, type, meta });
    }

    // ── PAYMENT REPORT ────────────────────────────────────────────────────
    if (type === 'payment') {
      const { records: payments, summary, meta } = await readPaymentReport(
        prisma, { AND: [invoiceInstaller, invoiceRouterScope] }, from, to, page,
      );

      const rows = payments.map((pay) => ({
        'رقم الفاتورة': pay.invoice?.invoiceNumber || '-',
        'اسم المشترك': pay.invoice?.customerName || '-',
        'اسم المستخدم': pay.invoice?.customerUsername || '-',
        'الهاتف': pay.invoice?.customerPhone || '-',
        'الفني المركّب': installerLabel(pay.invoice?.user?.installer),
        'المبلغ': pay.amount,
        'المبلغ (ر.ي)': formatRupiah(pay.amount),
        'طريقة الدفع': translatePaymentMethod(pay.method),
        'Status': pay.status,
        'تاريخ الدفع': formatDate(pay.paidAt),
        'ملاحظة': pay.notes || '-',
      }));

      return NextResponse.json({ success: true, rows, summary, type, meta });
    }

    // ── CUSTOMER REPORT ───────────────────────────────────────────────────
    if (type === 'customer') {
      const where: Prisma.pppoeUserWhereInput = {
        createdAt: { gte: from, lte: to },
        ...installerUserWhere(installerFilter),
        ...userRouterScope,
      };
      if (status !== 'all') {
        where.status = status;
      }

      const { records: customers, summary, meta } = await readCustomerReport(prisma, where, page);

      const rows = customers.map((c) => ({
        'ID': c.customerId || c.id.slice(0, 8),
        'الاسم': c.name,
        'اسم المستخدم': c.username,
        'الهاتف': c.phone,
        'البريد الإلكتروني': c.email || c.pppoeCustomer?.email || '-',
        'Status': c.status,
        'النوع': translateSubscriptionType(c.subscriptionType),
        'الباقة': c.profile?.name || '-',
        'سعر الباقة': c.profile?.price ? formatRupiah(c.profile.price) : '-',
        'المنطقة': c.area?.name || '-',
        'الفني المركّب': installerLabel(c.installer),
        'الرصيد': formatRupiah(c.balance),
        'التجديد التلقائي': c.autoRenewal ? 'نعم' : 'لا',
        'تاريخ التسجيل': formatDate(c.createdAt),
        'تاريخ الانتهاء': formatDate(c.expiredAt),
        'ملاحظة': c.comment || '-',
      }));

      return NextResponse.json({ success: true, rows, summary, type, meta });
    }

    // ── PROFILE / PACKAGE REVENUE REPORT ──────────────────────────────────
    if (type === 'profile') {
      const [invoices, profileCustomerCounts] = await Promise.all([
        prisma.invoice.findMany({
          where: {
            createdAt: { gte: from, lte: to },
            userId: { not: null },
            AND: [invoiceInstaller, invoiceRouterScope],
          },
          select: {
            amount: true,
            status: true,
            user: { select: { profile: { select: { id: true, name: true, price: true } } } },
          },
          orderBy: { createdAt: 'desc' },
          take: MAX_PROFILE_AGG_TAKE + 1,
        }),
        prisma.pppoeUser.groupBy({
          by: ['profileId'],
          where: {
            profileId: { not: null },
            ...installerUserWhere(installerFilter),
            ...userRouterScope,
          },
          _count: { _all: true },
        }),
      ]);

      const byProfile = new Map<
        string,
        {
          name: string;
          price: number;
          totalInvoice: number;
          paidCount: number;
          paidAmount: number;
          unpaidCount: number;
          unpaidAmount: number;
        }
      >();

      const customerCountMap = new Map(
        profileCustomerCounts.map((r) => [r.profileId as string, r._count._all]),
      );

      for (const inv of invoices.slice(0, MAX_PROFILE_AGG_TAKE)) {
        const profile = inv.user?.profile;
        const key = profile?.id ?? 'unknown';
        const name = profile?.name ?? 'بدون باقة';
        if (!byProfile.has(key)) {
          byProfile.set(key, {
            name,
            price: profile?.price ?? 0,
            totalInvoice: 0,
            paidCount: 0,
            paidAmount: 0,
            unpaidCount: 0,
            unpaidAmount: 0,
          });
        }
        const entry = byProfile.get(key)!;
        entry.totalInvoice += 1;
        if (inv.status === 'PAID') {
          entry.paidCount += 1;
          entry.paidAmount += inv.amount;
        } else if (inv.status === 'PENDING' || inv.status === 'OVERDUE') {
          entry.unpaidCount += 1;
          entry.unpaidAmount += inv.amount;
        }
      }

      const sortedEntries = Array.from(byProfile.entries()).sort(
        ([, a], [, b]) => b.paidAmount - a.paidAmount,
      );

      const rows = sortedEntries.map(([profileId, e]) => ({
        'الباقة': e.name,
        'السعر': e.price,
        'السعر (ر.ي)': formatRupiah(e.price),
        'عدد المشتركين': customerCountMap.get(profileId) ?? 0,
        'إجمالي الفواتير': e.totalInvoice,
        'مدفوع': e.paidCount,
        'الإيرادات (ر.ي)': formatRupiah(e.paidAmount),
        'غير مدفوع': e.unpaidCount,
        'المتأخرات (ر.ي)': formatRupiah(e.unpaidAmount),
      }));

      const summary = {
        total: rows.length,
        collectedAmount: sortedEntries.reduce((s, [, e]) => s + e.paidAmount, 0),
        outstandingAmount: sortedEntries.reduce((s, [, e]) => s + e.unpaidAmount, 0),
        totalAmount: sortedEntries.reduce((s, [, e]) => s + e.paidAmount, 0),
        paidAmount: sortedEntries.reduce((s, [, e]) => s + e.unpaidAmount, 0),
      };

      return NextResponse.json({
        success: true,
        rows,
        summary,
        type,
        meta: { limit: MAX_PROFILE_AGG_TAKE, truncated: invoices.length > MAX_PROFILE_AGG_TAKE },
      });
    }

    // ── INSTALLER REPORT ──────────────────────────────────────────────────
    if (type === 'installer') {
      const [installers, customerCounts, invoices] = await Promise.all([
        prisma.installer.findMany({
          select: { id: true, name: true, isActive: true },
          ...(installerFilter.kind === 'one' && { where: { id: installerFilter.id } }),
          take: 500,
        }),
        prisma.pppoeUser.groupBy({
          by: ['installerId'],
          where: { ...installerUserWhere(installerFilter), ...userRouterScope },
          _count: { _all: true },
        }),
        prisma.invoice.findMany({
          where: {
            createdAt: { gte: from, lte: to },
            userId: { not: null },
            AND: [invoiceInstaller, invoiceRouterScope],
          },
          select: { amount: true, status: true, user: { select: { installerId: true } } },
          orderBy: { createdAt: 'desc' },
          take: MAX_INSTALLER_AGG_TAKE + 1,
        }),
      ]);

      type Row = {
        name: string;
        active: boolean;
        customers: number;
        invoices: number;
        paid: number;
        paidAmount: number;
        unpaid: number;
        unpaidAmount: number;
      };
      const byInstaller = new Map<string, Row>();
      const installerById = new Map(installers.map((i) => [i.id, i]));
      let missingInstaller = false;
      const keyOf = (id: string | null | undefined) => id ?? '__none__';
      const rowFor = (id: string | null | undefined): Row => {
        const k = keyOf(id);
        if (!byInstaller.has(k)) {
          const inst = id ? installerById.get(id) : undefined;
          if (id && !inst) missingInstaller = true;
          byInstaller.set(k, {
            name: inst?.name ?? INSTALLER_UNSET_LABEL,
            active: inst?.isActive ?? true,
            customers: 0,
            invoices: 0,
            paid: 0,
            paidAmount: 0,
            unpaid: 0,
            unpaidAmount: 0,
          });
        }
        return byInstaller.get(k)!;
      };

      for (const c of customerCounts) rowFor(c.installerId).customers = c._count._all;
      for (const inv of invoices.slice(0, MAX_INSTALLER_AGG_TAKE)) {
        const r = rowFor(inv.user?.installerId);
        r.invoices += 1;
        if (inv.status === 'PAID') {
          r.paid += 1;
          r.paidAmount += inv.amount;
        } else if (inv.status === 'PENDING' || inv.status === 'OVERDUE') {
          r.unpaid += 1;
          r.unpaidAmount += inv.amount;
        }
      }

      const ordered = [...byInstaller.entries()].sort(([ka, a], [kb, b]) =>
        ka === '__none__'
          ? 1
          : kb === '__none__'
            ? -1
            : b.paidAmount - a.paidAmount || a.name.localeCompare(b.name, 'ar'),
      );
      const rows = ordered.map(([, r]) => ({
        'الفني المركّب': r.active ? r.name : `${r.name} (غير نشط)`,
        'عدد المشتركين': r.customers,
        'إجمالي الفواتير': r.invoices,
        'مدفوع': r.paid,
        'الإيرادات': r.paidAmount,
        'الإيرادات (ر.ي)': formatRupiah(r.paidAmount),
        'غير مدفوع': r.unpaid,
        'متأخرة': r.unpaidAmount,
        'المتأخرات (ر.ي)': formatRupiah(r.unpaidAmount),
      }));

      const summary = {
        total: rows.length,
        collectedAmount: ordered.reduce((s, [, r]) => s + r.paidAmount, 0),
        outstandingAmount: ordered.reduce((s, [, r]) => s + r.unpaidAmount, 0),
        totalAmount: ordered.reduce((s, [, r]) => s + r.paidAmount, 0),
        paidAmount: ordered.reduce((s, [, r]) => s + r.unpaidAmount, 0),
      };

      return NextResponse.json({
        success: true,
        rows,
        summary,
        type,
        meta: { limit: MAX_INSTALLER_AGG_TAKE, truncated: missingInstaller || invoices.length > MAX_INSTALLER_AGG_TAKE },
      });
    }

    return NextResponse.json(
      { error: 'Invalid type. Use: invoice | payment | customer | profile | installer' },
      { status: 400 },
    );
  } catch (error: any) {
    console.error('[LAPORAN API] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  } finally {
    reportSlot.release?.();
  }
}
