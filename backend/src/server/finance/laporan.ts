import { parseReportPage } from './admin-report';
import { completedPayment, externalReceipt, settlementMethod } from './payment-receipts';
import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { firstOfMonthWIBStr, todayWIBStr, WIB_OFFSET, WIB_TIMEZONE } from '@/lib/timezone';
import { splitInvoiceTax } from '@/lib/regulatory/levy';
import type { OperatorScope } from '@/server/auth/tenant-scope';
import { INSTALLER_UNSET_LABEL, parseInstallerFilter } from '@/server/services/installer.service';

export class ReportError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function positiveInt(params: URLSearchParams, key: string, fallback: number, max: number) {
  const value = params.get(key);
  if (value === null) return fallback;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) {
    throw new ReportError(400, 'رقم الصفحة أو حجمها غير صالح.');
  }
  return Number(value);
}

function midnight(day: string) {
  const utc = new Date(day + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(+utc) || utc.toISOString().slice(0, 10) !== day) {
    throw new ReportError(400, 'صيغة التاريخ غير صالحة.');
  }
  return new Date(day + 'T00:00:00' + WIB_OFFSET);
}

// Keep the same router ∩ branch rules as canAccessPppoeRecord. Re-resolve
// permissions on EVERY page, including exports pinned to an earlier snapshot.
function scopeSql(scope: OperatorScope, router: string, installer: string) {
  const restrictions: Prisma.Sql[] = [];
  if (scope.isDenied) throw new ReportError(403, 'لا تملك صلاحية عرض التقرير.');
  if (!scope.isGlobal) {
    if (scope.allowedRouterIds?.length) restrictions.push(Prisma.sql`u.routerId IN (${Prisma.join(scope.allowedRouterIds)})`);
    if (scope.allowedAreaId) restrictions.push(Prisma.sql`u.areaId = ${scope.allowedAreaId}`);
    if (!restrictions.length) throw new ReportError(403, 'لا يوجد نطاق مسموح للتقرير.');
  }
  if (router && router !== 'all') restrictions.push(Prisma.sql`u.routerId = ${router}`);
  const filter = parseInstallerFilter(installer);
  if (filter.kind === 'one') restrictions.push(Prisma.sql`u.installer_id = ${filter.id}`);
  if (filter.kind === 'none') restrictions.push(Prisma.sql`u.installer_id IS NULL`);
  return restrictions.length ? Prisma.join(restrictions, ' AND ') : Prisma.sql`1 = 1`;
}

// Never read historical package terms from the current subscription or catalog.
// Only the old renewal and upgrade formats explicitly recorded invoice terms.
const oldChange = Prisma.sql`i.invoiceType = 'ADDON' AND
  JSON_UNQUOTE(JSON_EXTRACT(i.additionalFees, '$.items[0].metadata.type')) IN ('package_change', 'package_upgrade')`;
const oldRenewalPrice = Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(i.additionalFees, '$.renewal.price'))`;
const issuance = Prisma.sql`
  COALESCE(i.issued_profile_id, CASE
    WHEN i.invoiceType = 'RENEWAL' THEN JSON_UNQUOTE(JSON_EXTRACT(i.additionalFees, '$.renewal.profileId'))
    WHEN ${oldChange} THEN JSON_UNQUOTE(JSON_EXTRACT(i.additionalFees, '$.items[0].metadata.newPackageId'))
  END) AS profileId,
  COALESCE(i.issued_profile_name, CASE
    WHEN i.invoiceType = 'TOPUP' THEN 'شحن رصيد'
    WHEN ${oldChange} THEN JSON_UNQUOTE(JSON_EXTRACT(i.additionalFees, '$.items[0].metadata.newPackageName'))
  END) AS profileName,
  COALESCE(i.issued_profile_price, CASE
    WHEN i.invoiceType = 'RENEWAL' AND ${oldRenewalPrice} REGEXP '^[0-9]{1,10}$'
      THEN CAST(${oldRenewalPrice} AS SIGNED)
    WHEN ${oldChange} THEN i.baseAmount
  END) AS profilePrice`;

const invoiceMetrics = Prisma.sql`
  COUNT(r.id) AS invoiceCount,
  SUM(r.status = 'PAID') AS paid, SUM(r.status = 'PENDING') AS pending,
  SUM(r.status = 'OVERDUE') AS overdue, SUM(r.status = 'CANCELLED') AS cancelled,
  SUM(IF(r.status = 'PAID', r.amount, 0)) AS paidAmount,
  SUM(IF(r.status = 'PENDING', r.amount, 0)) AS pendingAmount,
  SUM(IF(r.status = 'OVERDUE', r.amount, 0)) AS overdueAmount,
  SUM(IF(r.status = 'CANCELLED', r.amount, 0)) AS cancelledAmount,
  SUM(r.amount) AS totalAmount`;

const groupedMetrics = Prisma.sql`
  SUM(r.invoiceCount) AS invoiceCount, SUM(r.paid) AS paid, SUM(r.pending) AS pending,
  SUM(r.overdue) AS overdue, SUM(r.cancelled) AS cancelled,
  SUM(r.paidAmount) AS paidAmount, SUM(r.pendingAmount) AS pendingAmount,
  SUM(r.overdueAmount) AS overdueAmount, SUM(r.cancelledAmount) AS cancelledAmount,
  SUM(r.totalAmount) AS totalAmount`;

function queryFor(type: string, from: Date, until: Date, status: string, scope: Prisma.Sql, legacy: boolean) {
  const installer = Prisma.sql`LEFT JOIN installers t ON t.id = u.installer_id`;
  const customer = Prisma.sql`LEFT JOIN pppoe_users u ON u.id = i.userId`;
  const names = Prisma.sql`i.invoiceNumber, i.customerName, i.customerUsername, i.customerPhone, t.name AS installerName`;
  const namesVersion = Prisma.sql`r.invoiceNumber, r.customerName, r.customerUsername, r.customerPhone, r.installerName`;
  if (type === 'customer') {
    const filter = status === 'all' ? Prisma.empty : ['stop', 'stopped'].includes(status)
      ? Prisma.sql`AND u.status IN ('stop', 'stopped')` : Prisma.sql`AND u.status = ${status}`;
    return {
      rows: Prisma.sql`SELECT u.id, u.customer_id AS customerId, u.name, u.username, u.phone,
        COALESCE(NULLIF(u.email,''), c.email) AS email, u.status, u.subscriptionType, g.name AS profileName,
        u.snapshot_monthly_price AS profilePrice, a.name AS areaName, t.name AS installerName,
        u.balance, u.autoRenewal, u.createdAt, u.expiredAt, u.comment
        FROM pppoe_users u ${installer}
        LEFT JOIN pppoe_customers c ON c.id = u.pppoe_customer_id
        LEFT JOIN pppoe_profiles g ON g.id = u.profileId
        LEFT JOIN pppoe_areas a ON a.id = u.areaId
        WHERE ${scope} AND u.createdAt >= ${from} AND u.createdAt < ${until} ${filter}`,
      metrics: Prisma.sql`SUM(r.status = 'active') AS active, SUM(r.status = 'isolated') AS isolated,
        SUM(r.status IN ('stop', 'stopped')) AS stopped, SUM(r.status = 'expired') AS expired`,
      version: Prisma.sql`r.id,r.customerId,r.name,r.username,r.phone,r.email,r.status,r.subscriptionType,
        r.profileName,r.profilePrice,r.areaName,r.installerName,r.balance,r.autoRenewal,r.createdAt,r.expiredAt,r.comment`,
      order: Prisma.sql`r.createdAt DESC, r.id DESC`,
    };
  }
  if (type === 'payment') {
    // Legacy clients use totalAmount and have no separate settlement view.
    const filter = legacy ? Prisma.sql`AND ${externalReceipt}`
      : status === 'all' ? Prisma.empty
      : status === 'completed' ? Prisma.sql`AND ${completedPayment}`
      : Prisma.sql`AND p.status = ${status}`;
    return {
      rows: Prisma.sql`SELECT p.id, ${names}, p.amount, ${settlementMethod} AS method, p.status, p.paidAt, p.notes,
          CASE WHEN ${externalReceipt} THEN 'external' WHEN ${completedPayment} THEN 'internal'
            ELSE 'unsettled' END AS settlementKind
        FROM payments p JOIN invoices i ON i.id = p.invoiceId ${customer} ${installer}
        WHERE ${scope} AND p.paidAt >= ${from} AND p.paidAt < ${until} ${filter}`,
      metrics: Prisma.sql`SUM(r.amount) AS totalAmount,
        SUM(IF(r.settlementKind = 'external', r.amount, 0)) AS collectedAmount,
        SUM(IF(r.settlementKind = 'internal', r.amount, 0)) AS internalAmount,
        SUM(IF(r.settlementKind <> 'unsettled', r.amount, 0)) AS settledAmount`,
      version: Prisma.sql`r.id, ${namesVersion}, r.amount, r.method, r.status, r.paidAt, r.notes, r.settlementKind`,
      order: Prisma.sql`r.paidAt DESC, r.id DESC`,
    };
  }
  if (!['all', 'paid', 'pending', 'overdue', 'cancelled'].includes(status)) {
    throw new ReportError(400, 'حالة الفاتورة غير صالحة.');
  }
  const filter = status === 'all' ? Prisma.empty : Prisma.sql`AND i.status = ${status.toUpperCase()}`;
  const billed = Prisma.sql`FROM invoices i ${customer}
    WHERE ${scope} AND i.createdAt >= ${from} AND i.createdAt < ${until} ${filter}`;
  if (type === 'invoice') {
    return {
      rows: Prisma.sql`SELECT i.id, ${names}, ${issuance}, i.amount, i.taxRate, i.addonAmount, i.status,
        i.invoiceType, i.dueDate, i.paidAt, i.createdAt, i.notes
        FROM invoices i ${customer} ${installer}
        WHERE ${scope} AND i.createdAt >= ${from} AND i.createdAt < ${until} ${filter}`,
      metrics: invoiceMetrics,
      version: Prisma.sql`r.id, ${namesVersion}, r.profileId,r.profileName,r.profilePrice,r.amount,r.taxRate,r.addonAmount,
        r.status,r.invoiceType,r.dueDate,r.paidAt,r.createdAt,r.notes`,
      order: Prisma.sql`r.createdAt DESC, r.id DESC`,
    };
  }
  const moneyVersion = Prisma.sql`r.customers,r.invoiceCount,r.paid,r.pending,r.overdue,r.cancelled,
    r.paidAmount,r.pendingAmount,r.overdueAmount,r.cancelledAmount,r.totalAmount`;
  if (type === 'profile') {
    return {
      rows: Prisma.sql`SELECT r.profileId, r.profileName, r.profilePrice, COUNT(DISTINCT r.userId) AS customers,
        ${invoiceMetrics}
        FROM (SELECT i.id, i.userId, ${issuance}, i.amount, i.status ${billed}) r
        GROUP BY r.profileId, r.profileName, r.profilePrice`,
      metrics: groupedMetrics,
      version: Prisma.sql`r.profileId,r.profileName,r.profilePrice,${moneyVersion}`,
      order: Prisma.sql`r.paidAmount DESC, r.profileName, r.profileId, r.profilePrice`,
    };
  }
  if (type !== 'installer') throw new ReportError(400, 'نوع التقرير غير صالح.');
  // Each subscriber contributes one count, independent of how many bills they
  // have. Include unassigned/deleted links only when they pass the scope.
  return {
    rows: Prisma.sql`SELECT r.installerId, t.name AS installerName, t.isActive, SUM(r.customerCount) AS customers,
      ${invoiceMetrics}
      FROM (
        SELECT u.installer_id AS installerId, i.id, i.status, i.amount, 0 AS customerCount ${billed}
        UNION ALL
        SELECT u.installer_id, NULL, NULL, 0, 1 FROM pppoe_users u WHERE ${scope}
      ) r LEFT JOIN installers t ON t.id = r.installerId
      GROUP BY r.installerId, t.name, t.isActive`,
    metrics: groupedMetrics,
    version: Prisma.sql`r.installerId,r.installerName,r.isActive,${moneyVersion}`,
    order: Prisma.sql`r.installerId IS NULL, r.paidAmount DESC, r.installerName, r.installerId`,
  };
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
  MANUAL_TRANSFER: 'تحويل يدوي',
  CASHBACK: 'استرداد نقدي',
  WALLET: 'رصيد المحفظة',
  BALANCE: 'الرصيد',
  DISCOUNT: 'خصم',
  COLLECTOR_DISCOUNT: 'خصم المحصّل',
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
  return PAYMENT_METHOD_LABELS[method.toUpperCase()] || method;
}

const dates = new Intl.DateTimeFormat('en-GB', { timeZone: WIB_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const numbers = new Intl.NumberFormat('en-US');
const date = (value: Date | null) => value ? dates.format(value) : '-';
const money = (value: number) => numbers.format(value);

function integer(value: unknown) {
  const result = Number(value ?? 0);
  if (!Number.isSafeInteger(result)) throw new ReportError(422, 'تجاوز مبلغ التقرير حدود الدقة المدعومة.');
  return result;
}

interface ReportRow {
  id: string;
  customerId: string | null;
  name: string;
  username: string;
  phone: string;
  email: string | null;
  status: string;
  subscriptionType: string;
  profileId: string | null;
  profileName: string | null;
  profilePrice: number | bigint | null;
  areaName: string | null;
  installerName: string | null;
  balance: number;
  autoRenewal: boolean | number;
  createdAt: Date;
  expiredAt: Date | null;
  comment: string | null;
  invoiceNumber: string;
  customerName: string | null;
  customerUsername: string | null;
  customerPhone: string | null;
  amount: number;
  taxRate: Prisma.Decimal | null;
  addonAmount: number;
  invoiceType: string;
  dueDate: Date;
  paidAt: Date | null;
  notes: string | null;
  method: string;
  settlementKind: 'external' | 'internal' | 'unsettled';
  isActive: boolean | number | null;
  customers: bigint;
  invoiceCount: bigint;
  paid: bigint;
  pending: bigint;
  overdue: bigint;
  cancelled: bigint;
  paidAmount: Prisma.Decimal;
  pendingAmount: Prisma.Decimal;
  overdueAmount: Prisma.Decimal;
  cancelledAmount: Prisma.Decimal;
}

function displayRow(type: string, r: ReportRow) {
  const price = r.profilePrice == null ? null : integer(r.profilePrice);
  const formatted = price == null ? 'غير مثبت' : money(price);
  const installer = r.installerName ?? INSTALLER_UNSET_LABEL;
  const profile = r.profileName || (r.profileId ? 'غير مثبت (' + r.profileId + ')' : 'غير مثبت');
  if (type === 'customer') {
    return {
      'ID': r.customerId || r.id.slice(0, 8), 'الاسم': r.name, 'اسم المستخدم': r.username,
      'الهاتف': r.phone, 'البريد الإلكتروني': r.email || '-', 'Status': r.status,
      'النوع': translateSubscriptionType(r.subscriptionType), 'الباقة': r.profileName || '-',
      'سعر الباقة': formatted, 'المنطقة': r.areaName || '-', 'الفني المركّب': installer,
      'الرصيد': money(r.balance), 'التجديد التلقائي': r.autoRenewal ? 'نعم' : 'لا',
      'تاريخ التسجيل': date(r.createdAt), 'تاريخ الانتهاء': date(r.expiredAt), 'ملاحظة': r.comment || '-',
    };
  }
  if (type === 'profile' || type === 'installer') {
    const title = type === 'profile'
      ? { 'الباقة': profile, 'السعر': price, 'السعر (ر.ي)': formatted }
      : { 'الفني المركّب': r.isActive != null && !r.isActive ? installer + ' (غير نشط)' : installer };
    return {
      ...title,
      'عدد المشتركين': integer(r.customers), 'إجمالي الفواتير': integer(r.invoiceCount),
      'مدفوع': integer(r.paid), 'الإيرادات': integer(r.paidAmount), 'الإيرادات (ر.ي)': money(integer(r.paidAmount)),
      'غير مدفوع': integer(r.pending) + integer(r.overdue),
      'عدد المعلّقة': integer(r.pending), 'معلّقة': integer(r.pendingAmount), 'المعلّقة (ر.ي)': money(integer(r.pendingAmount)),
      'عدد المتأخرة': integer(r.overdue), 'متأخرة': integer(r.overdueAmount), 'المتأخرات (ر.ي)': money(integer(r.overdueAmount)),
      'عدد الملغاة': integer(r.cancelled), 'الملغاة (ر.ي)': money(integer(r.cancelledAmount)),
    };
  }
  const details = {
    'رقم الفاتورة': r.invoiceNumber, 'اسم المشترك': r.customerName || '-', 'اسم المستخدم': r.customerUsername || '-',
    'الهاتف': r.customerPhone || '-', 'الفني المركّب': installer, 'المبلغ': r.amount, 'المبلغ (ر.ي)': money(r.amount),
  };
  if (type === 'payment') {
    const external = r.settlementKind === 'external';
    const internal = r.settlementKind === 'internal';
    return {
      ...details,
      'نوع الحركة': external ? 'قبض خارجي' : internal ? 'تسوية داخلية' : 'غير مسوّاة',
      'المقبوض الخارجي': external ? r.amount : 0,
      'التسوية الداخلية': internal ? r.amount : 0,
      'طريقة الدفع': translatePaymentMethod(r.method), 'Status': r.status,
      'تاريخ الدفع': date(r.paidAt), 'ملاحظة': r.notes || '-',
    };
  }
  const { revenue, ppn } = splitInvoiceTax(r);
  return {
    ...details,
    'الباقة': profile, 'السعر': price, 'السعر (ر.ي)': formatted,
    'صافي الإيراد': revenue, 'صافي الإيراد (ر.ي)': money(revenue), 'الضريبة': ppn, 'الضريبة (ر.ي)': money(ppn),
    'Status': r.status, 'النوع': translateInvoiceType(r.invoiceType),
    'تاريخ الاستحقاق': date(r.dueDate), 'تاريخ السداد': date(r.paidAt),
    'تاريخ الإنشاء': date(r.createdAt), 'ملاحظة': r.notes || '-',
  };
}

export async function readLaporan(
  db: PrismaClient, operator: OperatorScope, params: URLSearchParams, { allowLegacy = false } = {},
) {
  const type = params.get('type') || 'invoice';
  const page = positiveInt(params, 'page', 1, 2_147_483_647);
  const canContinue = ['invoice', 'payment', 'customer'].includes(type);
  const legacy = allowLegacy && !params.has('page') && !params.has('snapshot');
  const cursor = legacy ? parseReportPage(params) : null;
  if ((legacy && !cursor) || (params.has('after') && (!cursor || !canContinue))) {
    throw new ReportError(400, 'حجم الصفحة أو مؤشر التقرير غير صالح.');
  }
  const limit = cursor?.limit ?? positiveInt(params, 'limit', 100, 1000);
  const from = midnight(params.get('dateFrom') || firstOfMonthWIBStr());
  const until = new Date(+midnight(params.get('dateTo') || todayWIBStr()) + 86_400_000);
  if (+from >= +until) throw new ReportError(400, 'تاريخ البداية بعد تاريخ النهاية.');
  // The legacy payment report represented actual receipts only. Paged
  // clients can opt into attempts and display collectedAmount separately.
  const status = legacy && type === 'payment' ? 'completed' : (params.get('status') || 'all').toLowerCase();
  const installer = params.get('installerId') || 'all';
  const router = params.get('routerId') || 'all';
  const scope = scopeSql(operator, router, installer);
  const query = queryFor(type, from, until, status, scope, legacy);
  const expected = params.get('snapshot');

  // Each HTTP request reads one repeatable view. Across requests, validate
  // the entire ordered dataset (including ties and displayed join values),
  // not merely the newest ID or a sum. A change aborts the export with 409.
  // BIT_XOR makes the row fingerprint independent of the aggregate query plan.
  const { summary, snapshot, data } = await db.$transaction(async tx => {
    const [{ revision, ...counts }] = await tx.$queryRaw<Record<string, unknown>[]>`
      SELECT COUNT(*) AS total, ${query.metrics},
        CAST(BIT_XOR(CAST(CONV(LEFT(SHA2(JSON_ARRAY(${query.version}), 256), 16), 16, 10) AS UNSIGNED)) AS CHAR) AS revision
      FROM (${query.rows}) r`;
    const summary: Record<string, number> = {};
    for (const [key, value] of Object.entries(counts)) summary[key] = integer(value);
    if ('paidAmount' in summary) {
      // Compatibility alias for invoice cohorts by issuance date only.
      // A receipt by payment date is available from type=payment.
      summary.collectedAmount = summary.paidAmount;
      summary.outstandingAmount = integer(summary.pendingAmount + summary.overdueAmount);
      if (type !== 'invoice') summary.totalAmount = integer(summary.collectedAmount + summary.outstandingAmount);
    }
    const snapshot = createHash('sha256').update(JSON.stringify([
      type, from, until, status, installer, router, operator.userId, operator.isGlobal,
      operator.allowedAreaId, operator.allowedRouterIds, summary, revision,
    ])).digest('hex');
    if (expected !== null && expected !== snapshot) {
      throw new ReportError(409, 'تغيّرت بيانات التقرير. حدّث التقرير قبل متابعة العرض أو التصدير.');
    }
    // Cursor lookup shares the filtered view and transaction with the
    // summary. Restrict only detail rows, preserving totals across pages.
    let position = Prisma.empty;
    if (cursor?.after) {
      const stamp = type === 'payment' ? Prisma.sql`r.paidAt` : Prisma.sql`r.createdAt`;
      const [anchor] = await tx.$queryRaw<{ stamp: Date }[]>`
        SELECT ${stamp} AS stamp FROM (${query.rows}) r WHERE r.id = ${cursor.after}`;
      if (!anchor) throw new ReportError(409, 'تغيّرت بيانات التقرير. أعد عرض التقرير.');
      position = Prisma.sql`WHERE (${stamp}, r.id) < (${anchor.stamp}, ${cursor.after})`;
    }
    const data = await tx.$queryRaw<ReportRow[]>`
      SELECT r.* FROM (${query.rows}) r ${position} ORDER BY ${query.order}
      LIMIT ${cursor ? limit + 1 : limit} OFFSET ${(page - 1) * limit}`;
    return { summary, snapshot, data };
  }, { isolationLevel: 'RepeatableRead', timeout: 30_000 });

  const total = summary.total;
  const totalPages = Math.ceil(total / limit);
  const hasMore = cursor ? data.length > limit : page < totalPages;
  return {
    success: true, type, rows: data.slice(0, limit).map(r => displayRow(type, r)), summary,
    meta: {
      page, limit, total, totalPages, hasMore, truncated: Boolean(cursor && (cursor.after || hasMore)), snapshot,
      ...(cursor && canContinue ? { nextCursor: hasMore ? data[limit - 1].id : null } : {}),
    },
  };
}
