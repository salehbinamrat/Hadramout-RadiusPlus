import { subscriberColumns, importHeaders, parseCsv, csvTemplate } from '@/lib/subscriber-import';
import { yemenMobile, yemenPhoneVariants } from '@/lib/yemen-phone';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { generateExcelBuffer } from '@/lib/utils/export';
import ExcelJS from 'exceljs';

function generateCustomerId(prefix = ''): string {
  return prefix + Math.floor(10000000 + Math.random() * 90000000).toString();
}

function generateId(): string {
  return Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
}

/**
 * Resolve a customerId for a new pppoeCustomer:
 * - If a non-empty value is provided and it's not already taken, use it.
 * - Otherwise auto-generate a unique 8-digit ID.
 */
async function resolveCustomerId(provided: string, prefix = ''): Promise<string> {
  if (provided) {
    const conflict = await prisma.pppoeCustomer.findUnique({ where: { customerId: provided }, select: { id: true } });
    if (!conflict) return provided;
  }
  let id = generateCustomerId(prefix);
  while (await prisma.pppoeCustomer.findUnique({ where: { customerId: id }, select: { id: true } })) {
    id = generateCustomerId(prefix);
  }
  return id;
}

export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;

  const scope = await resolveSessionOperatorScope(authCheck.session);
  if (scope.isDenied) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type');

  if (type === 'template') {
    const format = searchParams.get('format') || 'csv';

    if (format === 'xlsx') {
      const buffer = await generateExcelBuffer([], subscriberColumns, 'بيانات المشتركين');
      return new NextResponse(Buffer.from(buffer), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="template-customer.xlsx"',
        },
      });
    }

    // CSV fallback
    const csv = csvTemplate(subscriberColumns);

    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="template-customer.csv"',
      },
    });
  }

  return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
}

export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const scope = await resolveSessionOperatorScope(authCheck.session);
    // This template creates standalone customers, without subscriptions establishing router ownership.
    if (scope.isDenied || scope.allowedRouterIds?.length || (!scope.isGlobal && !scope.allowedAreaId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    const fileName = file.name.toLowerCase();
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let rows: Record<string, string>[] = [];
    let headers: string[] = [];

    if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(arrayBuffer as any);
      const sheet = workbook.worksheets[0];
      if (!sheet) {
        return NextResponse.json({ error: 'Empty workbook' }, { status: 400 });
      }
      const headerRow = sheet.getRow(1);
      headerRow.eachCell((cell, colIdx) => {
        headers[colIdx - 1] = (cell.value?.toString() || '').toLowerCase().trim();
      });
      sheet.eachRow((row, rowIdx) => {
        if (rowIdx === 1) return;
        const rowData: Record<string, string> = {};
        row.eachCell({ includeEmpty: true }, (cell, colIdx) => {
          rowData[headers[colIdx - 1]] = cell.value?.toString()?.trim() || '';
        });
        if (Object.values(rowData).some((v) => v !== '')) rows.push(rowData);
      });
    } else if (fileName.endsWith('.csv')) {
      const text = buffer.toString('utf-8');
      let records: string[][];
      try { records = parseCsv(text); }
      catch { return NextResponse.json({ error: 'تحقق من الفواصل والاقتباسات وعدد الأعمدة في ملف CSV.' }, { status: 400 }); }
      headers = (records.shift() ?? []).map(h => h.toLowerCase());
      for (const values of records) {
        rows.push(Object.fromEntries(headers.map((h, i) => [h, values[i] ?? ''])));
      }
    } else {
      return NextResponse.json({ error: 'صيغة الملف غير مدعومة. استخدم CSV أو XLSX.' }, { status: 400 });
    }

    if (rows.length === 0) {
      return NextResponse.json({ error: 'لا توجد صفوف بيانات في الملف' }, { status: 400 });
    }

    // Normalize headers
    const headerMap: Record<string, string> = {
      ...importHeaders(subscriberColumns),
      'رقم المشترك (اتركه فارغاً للتلقائي)': 'customerid',
      'معرف المشترك (فارغ = تلقائي)': 'customerid',
      'كلمة المرور *': 'password',
      'nama lengkap *': 'name',
      'nama lengkap': 'name',
      'nama': 'name',
      'name': 'name',
      'no. hp *': 'phone',
      'no. hp': 'phone',
      'no hp': 'phone',
      'telepon': 'phone',
      'phone': 'phone',
      'email': 'email',
      'alamat': 'address',
      'address': 'address',
      'no. ktp (16 digit)': 'idcardnumber',
      'no. ktp': 'idcardnumber',
      'no ktp': 'idcardnumber',
      'ktp': 'idcardnumber',
      'idcardnumber': 'idcardnumber',
      'id customer': 'customerid',
      'id مشترك': 'customerid',
      'customerid': 'customerid',
      'customer id': 'customerid',
      // Export columns to ignore (not importable)
      'no': '_no',
      'jumlah pppoe': '_pppoecount',
      'status': '_status',
      'terdaftar': '_createdat',
    };
    headers = headers.map((h) => headerMap[h] ?? h);
    rows = rows.map((row) => {
      const normalized: Record<string, string> = {};
      Object.entries(row).forEach(([k, v]) => {
        normalized[headerMap[k] ?? k] = v;
      });
      return normalized;
    });

    if (new Set(headers).size !== headers.length || headers.includes('')) {
      return NextResponse.json({ error: 'تأكد من وجود عنوان فريد لكل عمود.' }, { status: 400 });
    }
    const requiredColumns = ['name', 'phone'];
    const missingColumns = requiredColumns.filter((col) => !headers.includes(col));
    if (missingColumns.length > 0) {
      return NextResponse.json(
        { error: `الأعمدة المطلوبة غير موجودة: ${missingColumns.join(', ')}` },
        { status: 400 }
      );
    }

    if (scope.allowedAreaId && rows.some(row => row.areaid && row.areaid !== scope.allowedAreaId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const results = {
      success: 0,
      failed: 0,
      errors: [] as any[],
    };

    const co = await prisma.company.findFirst({ select: { customerIdPrefix: true } });
    const idPrefix = (co as any)?.customerIdPrefix?.trim() || '';

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        if (!row.name || !row.phone) {
          results.failed++;
          results.errors.push({ line: i + 2, error: 'الاسم ورقم الهاتف مطلوبان' });
          continue;
        }

        const digits = yemenMobile(row.phone);
        if (!digits) {
          results.failed++;
          results.errors.push({ line: i + 2, error: 'أدخل رقم جوال يمنيًا صحيحًا.' });
          continue;
        }
        row.phone = '+' + digits;
        if (row.idcardnumber) row.idcardnumber = row.idcardnumber.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15));
        if (row.idcardnumber && !/^[0-9]{1,20}$/.test(row.idcardnumber)) {
          results.failed++;
          results.errors.push({ line: i + 2, error: 'رقم الهوية يجب ألا يتجاوز 20 رقمًا' });
          continue;
        }

        const existing = await prisma.pppoeCustomer.findFirst({
          where: { phone: { in: yemenPhoneVariants(row.phone) } }, select: { id: true },
        });
        if (existing) {
          results.failed++;
          results.errors.push({ line: i + 2, error: 'رقم الهاتف مسجل مسبقاً' });
          continue;
        }

        await prisma.pppoeCustomer.create({
          select: { id: true },
          data: {
            areaId: scope.allowedAreaId,
            id: generateId(),
            customerId: await resolveCustomerId(row.customerid || '', idPrefix),
            name: row.name,
            phone: row.phone,
            email: row.email || null,
            address: row.address || null,
            idCardNumber: row.idcardnumber || null,
            isActive: true,
          },
        });

        results.success++;
      } catch {
        results.failed++;
        results.errors.push({ line: i + 2, error: 'تعذّر حفظ بيانات المشترك' });
      }
    }

    return NextResponse.json({ success: true, results }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'تعذّر استيراد البيانات' }, { status: 500 });
  }
}
