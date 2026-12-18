import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { formatCurrencyExport, formatDateExport } from "@/lib/utils/export";
import { requirePermission } from '@/server/middleware/api-auth';
import { formatWIB, getCurrentTimezone } from '@/lib/timezone';
import { formatInTimeZone } from 'date-fns-tz';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { buildTransactionFilters } from '@/server/services/billing/transaction-filter.service';
import { linkTransactionCustomersSafe } from '@/server/services/billing/transaction-customer.service';
import { installerLabel, NOT_CUSTOMER_LABEL } from '@/server/services/installer.service';

/** Installer column: the customer's installer, or why there is none. */
function transactionInstallerLabel(t: { pppoeUser?: { installer?: { name: string } | null } | null }): string {
  return t.pppoeUser ? installerLabel(t.pppoeUser.installer) : NOT_CUSTOMER_LABEL;
}

export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('reports.export');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { searchParams } = new URL(request.url);
    const format = searchParams.get("format") || "excel"; // excel or pdf
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const groupByInstaller = searchParams.get("groupBy") === "installer";

    // Same filters as the Riwayat Transaksi list (type, category, date,
    // search, installer), so the file holds what the screen shows.
    const scope = await resolveSessionOperatorScope(authCheck.session);
    const customers = buildPppoeScopeWhere(scope, searchParams.get('routerId'));
    if (!customers.allowed) return NextResponse.json({ error: 'لا توجد صلاحية للتصدير' }, { status: 403 });
    if (scope.isGlobal) await linkTransactionCustomersSafe();
    const { list: where } = buildTransactionFilters(searchParams);

    const transactions = await prisma.transaction.findMany({
      where: Object.keys(customers.where).length
        ? { AND: [where, { pppoeUser: customers.where }] } : where,
      include: {
        category: true,
        pppoeUser: { select: { name: true, installer: { select: { id: true, name: true } } } },
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
      take: 10001,
    });

    if (transactions.length > 10000) return NextResponse.json({ error: 'يتجاوز التصدير 10000 حركة. حدّد فترة أقصر.' }, { status: 413 });

    // Grouped export: same group order as the screen, dates ascending inside.
    if (groupByInstaller) {
      const rank = (t: (typeof transactions)[number]) =>
        !t.pppoeUser ? `2` : t.pppoeUser.installer ? `1${t.pppoeUser.installer.name.toLocaleLowerCase('ar-YE')}` : `0`;
      transactions.sort((a, b) => rank(a).localeCompare(rank(b), 'ar-YE') || a.date.getTime() - b.date.getTime());
    }

    const totalIncome = transactions
      .filter((t) => t.type === "INCOME")
      .reduce((sum, t) => sum + Number(t.amount), 0);

    const totalExpense = transactions
      .filter((t) => t.type === "EXPENSE")
      .reduce((sum, t) => sum + Number(t.amount), 0);

    const balance = totalIncome - totalExpense;

    // Income breakdown by category
    const pppoeIncome = transactions
      .filter(
        (t) => t.type === "INCOME" && t.categoryId === "cat-income-pppoe",
      )
      .reduce((sum, t) => sum + Number(t.amount), 0);
    const pppoeCount = transactions.filter(
      (t) => t.type === "INCOME" && t.categoryId === "cat-income-pppoe",
    ).length;

    const hotspotIncome = transactions
      .filter(
        (t) => t.type === "INCOME" && t.categoryId === "cat-income-hotspot",
      )
      .reduce((sum, t) => sum + Number(t.amount), 0);
    const hotspotCount = transactions.filter(
      (t) => t.type === "INCOME" && t.categoryId === "cat-income-hotspot",
    ).length;

    const installIncome = transactions
      .filter(
        (t) => t.type === "INCOME" && t.categoryId === "cat-income-instalasi",
      )
      .reduce((sum, t) => sum + Number(t.amount), 0);
    const installCount = transactions.filter(
      (t) => t.type === "INCOME" && t.categoryId === "cat-income-instalasi",
    ).length;

    if (format === "excel") {
      return await exportToExcel(transactions, {
        startDate,
        endDate,
        totalIncome,
        totalExpense,
        balance,
        pppoeIncome,
        pppoeCount,
        hotspotIncome,
        hotspotCount,
        installIncome,
        installCount,
      });
    } else {
      return exportToPDF(transactions, {
        startDate,
        endDate,
        totalIncome,
        totalExpense,
        balance,
        pppoeIncome,
        pppoeCount,
        hotspotIncome,
        hotspotCount,
        installIncome,
        installCount,
      });
    }
  } catch (error) {
    console.error("Export error:", error);
    return NextResponse.json(
      { error: "Failed to export data" },
      { status: 500 },
    );
  }
}

async function exportToExcel(transactions: any[], stats: any) {
  // Prepare data for Excel
  const data: Array<{
    التاريخ: string;
    الوصف: string;
    الفئة: string;
    النوع: string;
    المبلغ: number | string;
    المشترك?: string;
    الفني?: string;
    المرجع: string;
    ملاحظات: string;
  }> = transactions.map((t) => ({
    التاريخ: formatWIB(t.date, 'dd/MM/yyyy'),
    الوصف: t.description,
    الفئة: t.category.name,
    النوع: t.type === "INCOME" ? "إيراد" : "مصروف",
    المبلغ: Number(t.amount),
    المشترك: t.pppoeUser?.name || "-",
    الفني: transactionInstallerLabel(t),
    المرجع: t.reference || "-",
    ملاحظات: t.notes || "-",
  }));

  data.push({ التاريخ: "", الوصف: "", الفئة: "", النوع: "", المبلغ: "", المرجع: "", ملاحظات: "" });
  data.push({
    التاريخ: "الملخص",
    الوصف: "",
    الفئة: "",
    النوع: "",
    المبلغ: "",
    المرجع: "",
    ملاحظات: "",
  });
  data.push({
    التاريخ: "إجمالي الإيرادات",
    الوصف: "",
    الفئة: "",
    النوع: "",
    المبلغ: stats.totalIncome,
    المرجع: "",
    ملاحظات: "",
  });
  data.push({
    التاريخ: "  - PPPoE",
    الوصف: "",
    الفئة: "",
    النوع: "",
    المبلغ: stats.pppoeIncome || 0,
    المرجع: `${stats.pppoeCount || 0} معاملة`,
    ملاحظات: "",
  });
  data.push({
    التاريخ: "  - Hotspot",
    الوصف: "",
    الفئة: "",
    النوع: "",
    المبلغ: stats.hotspotIncome || 0,
    المرجع: `${stats.hotspotCount || 0} معاملة`,
    ملاحظات: "",
  });
  data.push({
    التاريخ: "  - التركيب",
    الوصف: "",
    الفئة: "",
    النوع: "",
    المبلغ: stats.installIncome || 0,
    المرجع: `${stats.installCount || 0} معاملة`,
    ملاحظات: "",
  });
  data.push({
    التاريخ: "إجمالي المصروفات",
    الوصف: "",
    الفئة: "",
    النوع: "",
    المبلغ: stats.totalExpense,
    المرجع: "",
    ملاحظات: "",
  });
  data.push({
    التاريخ: "صافي الرصيد",
    الوصف: "",
    الفئة: "",
    النوع: "",
    المبلغ: stats.balance,
    المرجع: "",
    ملاحظات: "",
  });

  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("الحركات المالية", { views: [{ rightToLeft: true }] });

  const headers = Object.keys(data[0] || {});
  worksheet.columns = headers.map(header => ({
    header: header,
    key: header,
    width: 15
  }));

  data.forEach(row => {
    worksheet.addRow(row);
  });

  // Generate buffer
  const buffer = await workbook.xlsx.writeBuffer();

  return new NextResponse(buffer, {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="Financial-Report-${stats.startDate || 'all'}-${stats.endDate || 'all'}.xlsx"`,
    },
  });
}

function exportToPDF(transactions: any[], stats: any) {
  // Generate PDF data for client-side rendering
  const headers = ['No', 'التاريخ', 'الوصف', 'الفئة', 'الفني', 'النوع', 'المبلغ'];
  
  const rows = transactions.map((t, idx) => [
    idx + 1,
    formatDateExport(t.date),
    t.description,
    t.category.name,
    transactionInstallerLabel(t),
    t.type === 'INCOME' ? 'إيرادات' : 'مصروفات',
    formatCurrencyExport(Number(t.amount))
  ]);

  const summary = [
    { label: 'إجمالي الإيرادات', value: formatCurrencyExport(stats.totalIncome) },
    { label: 'إجمالي المصروفات', value: formatCurrencyExport(stats.totalExpense) },
    { label: 'الرصيد', value: formatCurrencyExport(stats.balance) },
    { label: 'المعاملة', value: `${transactions.length}` }
  ];

  return NextResponse.json({
    transactions,
    stats,
    pdfData: {
      title: 'التقرير المالي - حضرموت رايدوس',
      headers,
      rows,
      summary,
      generatedAt: formatInTimeZone(new Date(), getCurrentTimezone(), 'dd MMM yyyy HH:mm')
    }
  });
}
