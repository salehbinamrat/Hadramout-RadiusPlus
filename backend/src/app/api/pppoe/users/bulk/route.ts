import { validSubscriberFilters, unpaid } from '@/server/services/subscriber-register';
import { buildPppoeScopeWhere, canAccessPppoeRecord } from '@/server/auth/tenant-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { accountColumns, importHeaders, parseCsv, csvTemplate, csvCell } from '@/lib/subscriber-import';
import { yemenMobile } from '@/lib/yemen-phone';
import { NextRequest, NextResponse } from 'next/server';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';
import { defaultPostpaidIsolirMode } from '@/server/services/billing/postpaid-isolir.service';
import { prisma } from '@/server/db/client';
import { randomUUID } from 'crypto';
import { generateExcelBuffer } from '@/lib/utils/export';
import ExcelJS from 'exceljs';
import { generateUniqueReferralCode } from '@/server/services/referral.service';
import { generateInvoiceNumber } from '@/server/services/billing/invoice.service';
import { quoteFirstPeriod } from '@/server/services/billing/first-period-quote';

function generateCustomerId(prefix = ''): string {
  return prefix + Math.floor(10000000 + Math.random() * 90000000).toString();
}

export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type');

  try {
    if (type === 'template') {
      const format = searchParams.get('format') || 'csv';

      if (format === 'xlsx') {
        const buffer = await generateExcelBuffer([], accountColumns, 'حسابات الاشتراك');
        return new NextResponse(Buffer.from(buffer), {
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': 'attachment; filename="pppoe-users-template.xlsx"',
          },
        });
      }

      // CSV fallback — column order must match XLSX template exactly
      const template = csvTemplate(accountColumns);

      return new NextResponse(template, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="pppoe-users-template.csv"',
        },
      });
    } else if (type === 'export') {
      // Export all users to CSV
      const paymentStatus = searchParams.get('paymentStatus');
      // P0 security: passwords excluded by default; require includePassword=true
      const includePassword = searchParams.get('includePassword') === 'true';
      const operator = await resolveSessionOperatorScope(authCheck.session);
      const router = searchParams.get('routerId');
      const area = searchParams.get('areaId');
      const scope = buildPppoeScopeWhere(operator, router === 'global' ? null : router);
      if (!scope.allowed || ((includePassword || router === 'global') && !operator.isGlobal) ||
          (area && area !== 'all' && operator.allowedAreaId && area !== operator.allowedAreaId)) {
        return NextResponse.json({ error: 'لا تملك صلاحية تصدير هذه البيانات.' }, { status: 403 });
      }
      if (!validSubscriberFilters(null, paymentStatus)) {
        return NextResponse.json({ error: 'مرشّح غير صالح.' }, { status: 400 });
      }
      if (paymentStatus === 'paid' || paymentStatus === 'unpaid') {
        const permission = await checkPermission(authCheck.userId, 'invoices.view');
        if (!permission.authorized) return permission.response;
      }
      // A backup may include stopped accounts, unlike the paginated register.
      const exportWhere = {
        AND: [scope.where],
        ...(router === 'global' && { routerId: null }),
        ...(area && area !== 'all' && { areaId: area }),
        ...(paymentStatus === 'unpaid' && { invoices: { some: unpaid } }),
        ...(paymentStatus === 'paid' && { invoices: { none: unpaid } }),
        ...(paymentStatus === 'isolated' && { status: 'isolated' }),
      };
      const users = await prisma.pppoeUser.findMany({
        where: exportWhere,
        select: {
          username: true,
          password: includePassword,
          name: true,
          phone: true,
          email: true,
          address: true,
          ipAddress: true,
          subscriptionType: true,
          billingDay: true,
          status: true,
          expiredAt: true,
          latitude: true,
          longitude: true,
          autoIsolationEnabled: true,
          createdAt: true,
          customerId: true,
          profile: { select: { name: true } },
          router: { select: { name: true } },
          area: { select: { name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });

      // Build CSV content — password only included when explicitly requested
      let csv = 'username,password,customerId,name,phone,email,address,area,ipAddress,subscriptionType,billingDay,status,profile,router,expiredAt,latitude,longitude,autoIsolationEnabled,createdAt\n';
      
      users.forEach(user => {
        const row = [
          user.username,
          includePassword ? (user.password || '') : '',
          (user as any).customerId || '',
          user.name,
          user.phone,
          user.email || '',
          user.address || '',
          (user as any).area?.name || '',
          user.ipAddress || '',
          (user as any).subscriptionType || 'POSTPAID',
          (user as any).billingDay || '',
          user.status,
          user.profile?.name || '',
          user.router?.name || 'Global',
          user.expiredAt ? new Date(user.expiredAt).toISOString().split('T')[0] : '',
          user.latitude ?? '',
          user.longitude ?? '',
          (user as any).autoIsolationEnabled !== false ? 'true' : 'false',
          new Date(user.createdAt).toISOString().split('T')[0],
        ];
        csv += row.map(csvCell).join(',') + '\n';
      });

      return new NextResponse(csv, {
        headers: {
          'Cache-Control': 'private, no-store',
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="pppoe-users-export-${new Date().toISOString().split('T')[0]}.csv"`,
        },
      });
    }

    return NextResponse.json({ error: 'Invalid type parameter' }, { status: 400 });
  } catch (error) {
    console.error('Subscriber export failed');
    return NextResponse.json(
      { error: 'Failed to process request' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('customers.edit');
    if (!authCheck.authorized) return authCheck.response;
    const formData = await request.formData();
    const file = formData.get('file') as File;

    if (!file || typeof file === 'string' || formData.getAll('file').length !== 1) {
      return NextResponse.json(
        { error: 'File is required' },
        { status: 400 }
      );
    }

    const operator = await resolveSessionOperatorScope(authCheck.session);
    if (operator.isDenied) return NextResponse.json({ error: 'لا تملك صلاحية الاستيراد.' }, { status: 403 });
    if (file.size > 10 * 1024 * 1024) return NextResponse.json({ error: 'الحد الأقصى للملف 10 ميغابايت.' }, { status: 413 });

    // Header normalization map — applied BEFORE row parsing so rowData uses normalized keys
    const headerNormalizeMap: Record<string, string> = {
      ...importHeaders(accountColumns),
      'رقم المشترك (اتركه فارغاً للتلقائي)': 'customerid',
      'معرف المشترك (فارغ = تلقائي)': 'customerid',
      'كلمة المرور *': 'password',
      // English (existing/fallback)
      'username': 'username',
      'password': 'password',
      'name': 'name',
      'phone': 'phone',
      'email': 'email',
      'address': 'address',
      'ipaddress': 'ipaddress',
      'ip address': 'ipaddress',
      'macaddress': 'macaddress',
      'mac address': 'macaddress',
      'subscriptiontype': 'subscriptiontype',
      'expiredat': 'expiredat',
      'billingday': 'billingday',
      'latitude': 'latitude',
      'longitude': 'longitude',
      'comment': 'comment',
      'komentar': 'comment',
      'mac': 'macaddress',
      'auto isolasi (true/false)': 'autoisolation',
      'auto isolasi': 'autoisolation',
      'aksi jatuh tempo': 'autoisolation',
      'autoisolationenabled': 'autoisolation',
      // Indonesian labels (from template)
      'username *': 'username',
      'password *': 'password',
      'nama lengkap *': 'name',
      'nama lengkap': 'name',
      'nama': 'name',
      'no. telepon *': 'phone',
      'no. telepon': 'phone',
      'no telepon': 'phone',
      'no. hp *': 'phone',
      'no. hp': 'phone',
      'telepon': 'phone',
      'alamat': 'address',
      'tipe langganan (postpaid/prepaid)': 'subscriptiontype',
      'tipe langganan': 'subscriptiontype',
      'tipe berlangganan (postpaid/prepaid)': 'subscriptiontype',
      'tipe berlangganan': 'subscriptiontype',
      'tanggal expired (yyyy-mm-dd)': 'expiredat',
      'tanggal expired': 'expiredat',
      'expired': 'expiredat',
      'hari فاتورة (1-31)': 'billingday',
      'hari فاتورة': 'billingday',
      'area/wilayah': 'area',
      'area': 'area',
      'wilayah': 'area',
      // Export columns: profile and router used for auto-resolution
      'no': '_no',
      'customerid': 'customerid',
      'id مشترك': 'customerid',
      'id مشترك (kosongkan = auto)': 'customerid',
      'customer id': 'customerid',
      'profile': 'profilename',
      'profile (opsional)': 'profilename',
      'profile (opsional, assign manual setelah import)': 'profilename',
      'status': '_status',
      'router': 'routername',
      'router (kosong = global)': 'routername',
      'created': '_created',
      'createdat': 'createdat',
      // Tanggal Register / registeredAt (maps to createdAt in DB)
      'tanggal register (yyyy-mm-dd)': 'createdat',
      'tanggal register': 'createdat',
      'tanggal registrasi': 'createdat',
      'tanggal terdaftar': 'createdat',
      'registered at': 'createdat',
      'registeredat': 'createdat',
      // Tagihan pertama
      'tagihan pertama (none/prorate/full)': 'firstinvoice',
      'tagihan pertama': 'firstinvoice',
      'first invoice': 'firstinvoice',
      'firstinvoice': 'firstinvoice',
    };

    // Parse file: support both CSV and XLSX/XLS
    const fileName = file.name.toLowerCase();
    const isExcel = fileName.endsWith('.xlsx') || fileName.endsWith('.xls');
    let rows: Record<string, string>[] = [];
    let headers: string[] = [];

    if (isExcel) {
      const arrayBuffer = await file.arrayBuffer();
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(arrayBuffer as any);
      const worksheet = workbook.worksheets[0];

      if (!worksheet) {
        return NextResponse.json({ error: 'Excel file has no worksheets' }, { status: 400 });
      }


      const headerRow = worksheet.getRow(1);
      headerRow.eachCell((cell, colNumber) => {
        headers[colNumber - 1] = String(cell.value ?? '').trim().toLowerCase();
      });
      headers = headers.map(h => headerNormalizeMap[h] ?? h);

      // Parse data rows (rowData uses normalized keys)
      worksheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return; // skip header row
        const rowData: Record<string, string> = {};
        let hasData = false;
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          const key = headers[colNumber - 1];
          if (key) {
            // Handle date cells — ExcelJS may parse dates as Date objects
            let val = '';
            if (cell.value instanceof Date) {
              val = cell.value.toISOString().split('T')[0];
            } else if (cell.value !== null && cell.value !== undefined && typeof cell.value === 'object') {
              // Handle ExcelJS complex cell types: CellHyperlinkValue ({ text, hyperlink }),
              // CellRichTextValue ({ richText: [{text}] }), CellFormulaValue ({ formula, result })
              const cv = cell.value as any;
              if (Array.isArray(cv.richText)) {
                val = cv.richText.map((r: any) => String(r.text ?? '')).join('').trim();
              } else if (typeof cv.text === 'string') {
                // Hyperlink cell — contains { text: 'user@domain', hyperlink: 'mailto:...' }
                val = cv.text.trim();
              } else if ('result' in cv) {
                val = String(cv.result ?? '').trim();
              } else {
                val = cell.text?.trim() || '';
              }
            } else {
              val = String(cell.value ?? '').trim();
            }
            rowData[key] = val;
            if (val) hasData = true;
          }
        });
        if (hasData) rows.push(rowData);
      });

    } else {
      const text = await file.text();
      let records: string[][];
      try { records = parseCsv(text); }
      catch { return NextResponse.json({ error: 'تحقق من الفواصل والاقتباسات وعدد الأعمدة في ملف CSV.' }, { status: 400 }); }
      headers = (records.shift() ?? []).map(h => h.toLowerCase());
      headers = headers.map(h => headerNormalizeMap[h] ?? h);
      for (const values of records) {
        rows.push(Object.fromEntries(headers.map((h, i) => [h, values[i] ?? ''])));
      }
    }

    if (rows.length === 0) {

      return NextResponse.json({ error: 'No data rows found in file' }, { status: 400 });
    }

    // Limit max rows to prevent timeout/memory issues
    const MAX_IMPORT_ROWS = 1000;
    if (rows.length > MAX_IMPORT_ROWS) {
      return NextResponse.json(
        { error: `الحد الأقصى هو ${MAX_IMPORT_ROWS} صفاً لكل عملية استيراد، والملف يحتوي على ${rows.length} صفاً. يرجى تقسيمه إلى عدة ملفات.` },
        { status: 400 }
      );
    }

    // Required columns check — password is optional (auto-generated if missing)
    if (new Set(headers).size !== headers.length || headers.includes('')) {
      return NextResponse.json({ error: 'تأكد من وجود عنوان فريد لكل عمود.' }, { status: 400 });
    }
    const requiredColumns = ['username', 'name', 'phone'];
    const missingColumns = requiredColumns.filter(col => !headers.includes(col));
    if (missingColumns.length > 0) {
      return NextResponse.json(
        { error: `الأعمدة المطلوبة غير موجودة: ${missingColumns.join(', ')}. أعمدة الملف: ${headers.join(', ')}` },
        { status: 400 }
      );
    }

    const [allProfiles, allRouters, co, isolirMode] = await Promise.all([
      prisma.pppoeProfile.findMany({ select: { id: true, name: true, price: true, groupName: true, validityUnit: true, validityValue: true } }),
      prisma.router.findMany({ select: { id: true, name: true } }),
      prisma.company.findFirst({ select: { customerIdPrefix: true } }),
      defaultPostpaidIsolirMode(),
    ]);
    const profileByNameMap = new Map(allProfiles.map(p => [p.name.trim().toLowerCase(), p]));
    const routerByNameMap = new Map(allRouters.map(r => [r.name.trim().toLowerCase(), r]));
    const idPrefix = co?.customerIdPrefix?.trim() || '';

    // Process data rows inside a transaction for atomicity
    const results = await prisma.$transaction(async (tx) => {
      const results = {
        success: 0,
        updated: 0,
        failed: 0,
        errors: [] as any[],
      };

      const areas = new Map<string, { id: string } | null>();
      const resolveArea = async (name: string) => {
        if (!areas.has(name)) {
          const exact = await tx.pppoeArea.findFirst({ where: { name }, select: { id: true }, orderBy: { id: 'asc' } });
          const partial = exact ? [] : await tx.pppoeArea.findMany({
            where: { name: { contains: name } }, select: { id: true }, take: 2,
          });
          areas.set(name, exact ?? (partial.length === 1 ? partial[0] : null));
        }
        return areas.get(name);
      };

      for (let i = 0; i < rows.length; i++) {
        const rowData = rows[i];

        try {
          if (!rowData.username || !rowData.name || !rowData.phone) {
            results.failed++;
            results.errors.push({
              line: i + 2,
              username: rowData.username || 'unknown',
              error: 'أدخل اسم المستخدم والاسم ورقم الجوال',
            });
            continue;
          }

          const digits = yemenMobile(rowData.phone);
          if (!digits) {
            results.failed++;
            results.errors.push({ line: i + 2, error: 'أدخل رقم جوال يمنيًا صحيحًا.' });
            continue;
          }
          rowData.phone = '+' + digits;
          // عند تحديث حساب، تبقى كلمة المرور دون تغيير إذا كانت الخانة فارغة.

          // Resolve subscriptionType (POSTPAID default)
          const rawSubType = (rowData.subscriptiontype || '').toUpperCase();
          const subscriptionType = rawSubType === 'PREPAID' ? 'PREPAID' : 'POSTPAID';

          // Resolve profile for this row from 'profilename' column (set by export's "Profile" header)
          const rowProfileName = rowData.profilename?.trim() || '';
          const rowProfile = rowProfileName ? (profileByNameMap.get(rowProfileName.toLowerCase()) || null) : null;

          // Resolve router for this row from 'routername' column (set by export's "Router" header)
          let rowRouterId: string | null = null;
          const rowRouterName = rowData.routername?.trim() || '';
          if (rowRouterName && rowRouterName.toLowerCase() !== 'global') {
            const foundRouter = routerByNameMap.get(rowRouterName.toLowerCase());
            if (!foundRouter) {
              results.failed++;
              results.errors.push({ line: i + 2, error: 'الراوتر غير موجود. راجع اسم الراوتر.' });
              continue;
            }
            rowRouterId = foundRouter.id;
          }

          // Check if username already exists → upsert (update existing user for backup/restore workflow)
          const existingUser = await tx.pppoeUser.findUnique({
            where: { username: rowData.username },
            select: { id: true, username: true, password: true, updatedAt: true, status: true, approvalStatus: true, connectionType: true, email: true, address: true, areaId: true,
              routerId: true, profileId: true, profile: { select: { id: true, price: true, groupName: true } } },
          });

          const areaRec = rowData.area?.trim() ? await resolveArea(rowData.area.trim()) : null;
          if (rowData.area?.trim() && !areaRec) {
            results.failed++;
            results.errors.push({ line: i + 2, error: 'اسم المنطقة غير موجود أو غير محدد بدقة.' });
            continue;
          }
          const destination = {
            routerId: rowRouterId ?? existingUser?.routerId ?? null,
            areaId: areaRec?.id ?? existingUser?.areaId ?? null,
          };
          if ((existingUser && !canAccessPppoeRecord(operator, existingUser)) || !canAccessPppoeRecord(operator, destination)) {
            results.failed++;
            results.errors.push({ line: i + 2, error: 'الحساب أو المنطقة أو الراوتر خارج نطاق الصلاحية.' });
            continue;
          }
          if ((existingUser && (existingUser.status !== 'active' || existingUser.connectionType !== 'PPPOE' ||
              (existingUser.approvalStatus && existingUser.approvalStatus !== 'approved'))) ||
              (rowData._status && rowData._status.toLowerCase() !== 'active')) {
            results.failed++;
            results.errors.push({ line: i + 2, error: 'لا يمكن تفعيل الحساب أو تغيير نوعه من ملف الاستيراد.' });
            continue;
          }
          if (existingUser && existingUser.routerId !== destination.routerId) {
            results.failed++;
            results.errors.push({ line: i + 2, error: 'استخدم إجراء نقل المشترك لتغيير الراوتر.' });
            continue;
          }
          const password = rowData.password || existingUser?.password || randomUUID().replace(/-/g, '').slice(0, 16);
          if (existingUser) {
            // Use resolved profile from file, or fall back to existing user's profile
            // If neither is available, set profileId to null (admin can assign later)
            const upsertProfile = rowProfile || existingUser.profile;
            if (!upsertProfile && rowProfileName) {
              results.errors.push({
                line: i + 2,
                username: rowData.username,
                error: `الباقة "${rowProfileName}" غير موجودة — يرجى تعيين الباقة يدوياً بعد الاستيراد`,
              });
            }

            const updateData: any = {
              password: password,
              name: rowData.name,
              phone: rowData.phone,
              email: rowData.email || existingUser.email,
              address: rowData.address || existingUser.address,
              profileId: upsertProfile ? upsertProfile.id : null,
              ...(upsertProfile && upsertProfile.id !== existingUser.profileId && { snapshotMonthlyPrice: upsertProfile.price }),
              routerId: rowRouterId !== null ? rowRouterId : existingUser.routerId,
            };

            if (rawSubType) updateData.subscriptionType = subscriptionType;
            if (rowData.ipaddress && rowData.ipaddress.trim()) updateData.ipAddress = rowData.ipaddress.trim();
            if (rowData.billingday && rowData.billingday !== '') {
              const bd = parseInt(rowData.billingday, 10);
              if (!isNaN(bd) && bd >= 1 && bd <= 31) updateData.billingDay = bd;
            }
            if (rowData.expiredat && rowData.expiredat !== '') {
              const d = new Date(rowData.expiredat);
              if (!isNaN(d.getTime())) updateData.expiredAt = d;
            }
            if (rowData.latitude && rowData.longitude) {
              const lat = parseFloat(rowData.latitude); const lng = parseFloat(rowData.longitude);
              if (!isNaN(lat) && !isNaN(lng)) { updateData.latitude = lat; updateData.longitude = lng; }
            }
            if (rowData.area && rowData.area.trim()) {
              if (areaRec) updateData.areaId = areaRec.id;
            }
            if (rowData.autoisolation !== undefined && rowData.autoisolation !== '') {
              updateData.autoIsolationEnabled = rowData.autoisolation.toLowerCase() !== 'false' && rowData.autoisolation !== '0';
            }
            if (rowData.comment && rowData.comment.trim()) updateData.comment = rowData.comment.trim();
            if (rowData.macaddress && rowData.macaddress.trim()) updateData.macAddress = rowData.macaddress.trim();

            await tx.pppoeUser.update({
              where: { id: existingUser.id, updatedAt: existingUser.updatedAt,
                areaId: existingUser.areaId, routerId: existingUser.routerId },
              data: updateData,
            });

            // Sync RADIUS: update password and profile — with nas_identifier for multi-tenant isolation
            const upsertNasId = rowRouterId !== null ? rowRouterId : (existingUser.routerId || null);
            await tx.$executeRaw`DELETE FROM radcheck WHERE username = ${existingUser.username} AND (nas_identifier = ${upsertNasId} OR (nas_identifier IS NULL AND ${upsertNasId} IS NULL))`;
            await tx.$executeRaw`
              INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
              VALUES (${existingUser.username}, 'Cleartext-Password', ':=', ${password}, ${upsertNasId})
            `;
            await tx.$executeRaw`DELETE FROM radusergroup WHERE username = ${existingUser.username} AND (nas_identifier = ${upsertNasId} OR (nas_identifier IS NULL AND ${upsertNasId} IS NULL))`;
            if (upsertProfile) {
              await tx.$executeRaw`
                INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
                VALUES (${existingUser.username}, ${upsertProfile.groupName}, 1, ${upsertNasId})
              `;
            }
            if (updateData.ipAddress) {
              await tx.$executeRaw`DELETE FROM radreply WHERE username = ${existingUser.username} AND (nas_identifier = ${upsertNasId} OR (nas_identifier IS NULL AND ${upsertNasId} IS NULL))`;
              await tx.$executeRaw`
                INSERT INTO radreply (username, attribute, op, value, nas_identifier)
                VALUES (${existingUser.username}, 'Framed-IP-Address', ':=', ${updateData.ipAddress}, ${upsertNasId})
              `;
            }

            results.updated++;
            continue;
          }

          // New user: profile is optional — import without profile if not found
          if (!rowProfile) {
            results.errors.push({
              line: i + 2,
              username: rowData.username,
              error: `الباقة "${rowProfileName || 'عمود الباقة غير موجود'}" غير متوفرة. تم الاستيراد دون باقة، ويمكن تعيينها يدويًا.`,
            });
          }

          const userData: any = {
            id: randomUUID(),
            username: rowData.username,
            password: password,
            name: rowData.name,
            phone: rowData.phone,
            email: rowData.email || null,
            address: rowData.address || null,
            ipAddress: rowData.ipaddress || null,
            profileId: rowProfile ? rowProfile.id : null,
            routerId: rowRouterId,
            status: 'active',
            subscriptionType,
            postpaidIsolirMode: isolirMode,
          };

          // billingDay — only meaningful for POSTPAID
          if (rowData.billingday && rowData.billingday !== '') {
            const bd = parseInt(rowData.billingday, 10);
            if (!isNaN(bd) && bd >= 1 && bd <= 31) {
              userData.billingDay = bd;
            }
          }

          // expiredAt — provided for PREPAID users
          if (rowData.expiredat && rowData.expiredat !== '') {
            const d = new Date(rowData.expiredat);
            if (!isNaN(d.getTime())) {
              userData.expiredAt = d;
            }
          }

          // Coordinates
          if (rowData.latitude && rowData.longitude && rowData.latitude !== '' && rowData.longitude !== '') {
            const lat = parseFloat(rowData.latitude);
            const lng = parseFloat(rowData.longitude);
            if (!isNaN(lat) && !isNaN(lng)) {
              userData.latitude = lat;
              userData.longitude = lng;
            }
          }

          // Area lookup by name
          if (rowData.area && rowData.area.trim() !== '') {
            if (areaRec) userData.areaId = areaRec.id;
          }

          // Optional fields
          if (rowData.comment && rowData.comment.trim()) {
            userData.comment = rowData.comment.trim();
          }
          if (rowData.macaddress && rowData.macaddress.trim()) {
            userData.macAddress = rowData.macaddress.trim();
          }
          if (rowData.autoisolation !== undefined && rowData.autoisolation !== '') {
            userData.autoIsolationEnabled = rowData.autoisolation.toLowerCase() !== 'false' && rowData.autoisolation !== '0';
          }

          // Tanggal Register / registeredAt — maps to createdAt in DB
          if (rowData.createdat && rowData.createdat !== '') {
            const d = new Date(rowData.createdat);
            if (!isNaN(d.getTime())) userData.createdAt = d;
          }

          // Generate unique referral code for new user
          userData.referralCode = await generateUniqueReferralCode();

          // Resolve customerId: use from file if provided, otherwise auto-generate unique ID (with prefix)
          const fileCustomerId = rowData.customerid?.trim() || '';
          if (fileCustomerId) {
            // Verify uniqueness of the provided customerId
            const custIdConflict = await tx.pppoeUser.findUnique({ where: { customerId: fileCustomerId } });
            userData.customerId = custIdConflict ? generateCustomerId(idPrefix) : fileCustomerId;
          } else {
            userData.customerId = generateCustomerId(idPrefix);
          }
          // Ensure uniqueness (re-generate on collision)
          while (await tx.pppoeUser.findUnique({ where: { customerId: userData.customerId } })) {
            userData.customerId = generateCustomerId(idPrefix);
          }

          const newUser = await tx.pppoeUser.create({
            data: {
              ...userData,
              snapshotMonthlyPrice: rowProfile?.price ?? null,
            },
          });

          // Sync to RADIUS — with nas_identifier for multi-tenant isolation
          // radcheck (password) always inserted; radusergroup only if profile exists
          const newNasId = rowRouterId || null;
          await tx.$executeRaw`DELETE FROM radcheck WHERE username = ${newUser.username} AND (nas_identifier = ${newNasId} OR (nas_identifier IS NULL AND ${newNasId} IS NULL))`;
          await tx.$executeRaw`
            INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
            VALUES (${newUser.username}, 'Cleartext-Password', ':=', ${newUser.password}, ${newNasId})
          `;

          if (rowProfile) {
            await tx.$executeRaw`
              DELETE FROM radusergroup WHERE username = ${newUser.username} AND (nas_identifier = ${newNasId} OR (nas_identifier IS NULL AND ${newNasId} IS NULL))
            `;

            await tx.$executeRaw`
              INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
              VALUES (${newUser.username}, ${rowProfile.groupName}, 1, ${newNasId})
            `;
          };

          if (newUser.ipAddress) {
            await tx.$executeRaw`DELETE FROM radreply WHERE username = ${newUser.username} AND (nas_identifier = ${newNasId} OR (nas_identifier IS NULL AND ${newNasId} IS NULL))`;
            await tx.$executeRaw`
              INSERT INTO radreply (username, attribute, op, value, nas_identifier)
              VALUES (${newUser.username}, 'Framed-IP-Address', ':=', ${newUser.ipAddress}, ${newNasId})
            `;
          }

          // Mark as synced
          await tx.pppoeUser.update({
            where: { id: newUser.id },
            data: { syncedToRadius: true },
          });

          // Create first invoice if requested (none/prorate/full) — only if profile exists
          const rawFirstInvoice = (rowData.firstinvoice || '').toLowerCase().trim();
          const doFirstInvoice = rawFirstInvoice === 'prorate' || rawFirstInvoice === 'full';
          if (doFirstInvoice && newUser.expiredAt && rowProfile) {
            try {
              // Importing keeps the expiry from the file, so only a postpaid customer is prorated here;
              // the amount comes from the same calculation as every other first invoice.
              let invoiceAmount = rowProfile.price;
              if (rawFirstInvoice === 'prorate' && subscriptionType !== 'PREPAID') {
                invoiceAmount = quoteFirstPeriod({
                  subscriptionType: 'POSTPAID',
                  prorate: true,
                  activation: userData.createdAt ? new Date(userData.createdAt) : new Date(),
                  billingDay: userData.billingDay,
                  price: rowProfile.price,
                  validity: rowProfile,
                }).serviceAmount;
              }
              const invId = randomUUID();
              const invNumber = generateInvoiceNumber();
              await tx.invoice.create({
                data: {
                  issuedProfileId: rowProfile.id,
                  issuedProfileName: rowProfile.name,
                  issuedProfilePrice: rowProfile.price,
                  id: invId,
                  invoiceNumber: invNumber,
                  userId: newUser.id,
                  amount: invoiceAmount,
                  baseAmount: invoiceAmount,
                  dueDate: newUser.expiredAt,
                  status: 'PENDING',
                  invoiceType: 'MONTHLY',
                  customerName: newUser.name,
                  customerPhone: newUser.phone,
                  customerUsername: newUser.username,
                  createdAt: new Date(),
                },
              });
            } catch {
              // Avoid committing a subscriber without the requested first invoice.
              throw new Error('Initial invoice failed');
            }
          }

          results.success++;
        } catch {
          // Validation errors above may skip individual rows. A failed database
          // write must roll back its subscription, RADIUS and invoice together.
          throw new Error(`Import failed at row ${i + 2}`);
        }
      }

      return results;
    }, {
      timeout: 120000, // 2 minutes for large imports
    });

    return NextResponse.json({
      success: true,
      results,
    });
  } catch (error) {
    console.error('Subscriber import rolled back');
    return NextResponse.json(
      { error: 'Failed to import users' },
      { status: 500 }
    );
  }
}
