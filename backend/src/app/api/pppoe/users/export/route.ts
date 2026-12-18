import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { generateExcelBuffer, formatDateExport } from '@/lib/utils/export';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { formatWIB } from '@/lib/timezone';
import { installerLabel, installerUserWhere, parseInstallerFilter } from '@/server/services/installer.service';

export async function GET(req: NextRequest) {
  // Any signed-in admin could export before; now the same permission as the list.
  const auth = await requirePermission('customers.view');
  if (!auth.authorized) {
    return auth.response;
  }
  const operatorScope = await resolveSessionOperatorScope(auth.session);
  if (operatorScope.isDenied) {
    return NextResponse.json({ error: 'ليس لديك صلاحية تصدير بيانات المشتركين.' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const format = searchParams.get('format') || 'excel';
  const profileId = searchParams.get('profileId');
  const routerId = searchParams.get('routerId');
  const status = searchParams.get('status');
  const paymentStatus = searchParams.get('paymentStatus');
  const areaId = searchParams.get('areaId');
  const search = searchParams.get('search')?.trim();
  const installerFilter = parseInstallerFilter(searchParams.get('installerId'));
  // P0 security: passwords are excluded by default. Admin must explicitly
  // request includePassword=true for backup exports containing credentials.
  const includePassword = searchParams.get('includePassword') === 'true';
  // PPPoE passwords are credentials for every customer line: Super Admin only.
  if (includePassword && auth.session.user.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'تصدير كلمات مرور المشتركين متاح للمدير العام فقط.' }, { status: 403 });
  }

  try {
    const where: any = {};
    
    if (profileId) {
      where.profileId = profileId;
    }
    
    const pppoeScope = buildPppoeScopeWhere(
      operatorScope,
      routerId && routerId !== 'global' && routerId !== 'all' ? routerId : null,
    );
    if (!pppoeScope.allowed) {
      return NextResponse.json({ error: 'ليس لديك صلاحية تصدير مشتركي هذه الشبكة.' }, { status: 403 });
    }
    if (routerId === 'global') {
      if (!operatorScope.isGlobal) {
        return NextResponse.json({ error: 'عرض المشتركين غير المسندين لراوتر متاح للمدير العام فقط.' }, { status: 403 });
      }
      where.routerId = null;
    } else {
      Object.assign(where, pppoeScope.where);
    }
    
    if (status) {
      where.status = status;
    }

    // Same filters as the Data Pelanggan list, so the file matches the screen
    if (areaId) {
      if (!operatorScope.isGlobal && operatorScope.allowedAreaId && operatorScope.allowedAreaId !== areaId) {
        return NextResponse.json({ error: 'ليس لديك صلاحية تصدير مشتركي هذه المنطقة.' }, { status: 403 });
      }
      where.areaId = areaId;
    }
    if (search) {
      where.OR = [
        { username: { contains: search } },
        { name: { contains: search } },
        { phone: { contains: search } },
        { customerId: { contains: search } },
      ];
    }
    Object.assign(where, installerUserWhere(installerFilter));

    // Payment status filter via invoice join
    if (paymentStatus === 'unpaid') {
      where.invoices = { some: { status: { in: ['PENDING', 'OVERDUE'] } } };
    } else if (paymentStatus === 'paid') {
      where.NOT = { invoices: { some: { status: { in: ['PENDING', 'OVERDUE'] } } } };
    } else if (paymentStatus === 'isolated') {
      where.status = 'isolated';
    }

    // Fetch PPPoE users with relations
    // P0 security: password is only fetched when includePassword=true
    const users = await prisma.pppoeUser.findMany({
      where,
      select: {
        id: true,
        username: true,
        password: includePassword, // Only select password when explicitly requested
        name: true,
        phone: true,
        email: true,
        address: true,
        ipAddress: true,
        macAddress: true,
        billingDay: true,
        expiredAt: true,
        comment: true,
        latitude: true,
        longitude: true,
        createdAt: true,
        subscriptionType: true,
        status: true,
        customerId: true,
        profile: { select: { name: true } },
        router: { select: { id: true, name: true, nasname: true } },
        area: { select: { name: true } },
        installer: { select: { name: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    if (format === 'pdf') {
      // Generate PDF data for client-side rendering
      const headers = ['No', 'Username', 'Password', 'الاسم', 'Phone', 'Profile', 'فنّي التركيب', 'Status', 'Expired', 'Router'];
      const rows = users.map((u, idx) => [
        idx + 1,
        u.username,
        includePassword ? (u.password || '') : '••••••',
        u.name,
        u.phone,
        u.profile?.name || 'بدون باقة',
        installerLabel(u.installer),
        u.status === 'active' ? 'نشط' : u.status === 'isolated' ? 'معزول' : u.status === 'blocked' ? 'Block' : 'Stop',
        u.expiredAt ? formatDateExport(u.expiredAt) : '-',
        u.router?.name || 'Global'
      ]);

      const summary = [
        { label: 'Total المشترك', value: users.length.toString() },
        { label: 'نشط', value: users.filter(u => u.status === 'active').length.toString() },
        { label: 'معزول', value: users.filter(u => u.status === 'isolated').length.toString() },
        { label: 'Block', value: users.filter(u => u.status === 'blocked').length.toString() },
        { label: 'Stop', value: users.filter(u => u.status === 'stop').length.toString() }
      ];

      return NextResponse.json({
        pdfData: {
          title: 'قائمة المشتركين PPPoE - حضرموت رايدوس',
          headers,
          rows,
          summary,
          generatedAt: formatWIB(new Date())
        }
      });
    }

    // Excel export
    const columns = [
      { key: 'no', header: 'No', width: 6 },
      { key: 'customerId', header: 'ID المشترك', width: 14 },
      { key: 'username', header: 'Username', width: 20 },
      { key: 'password', header: 'Password', width: 20 },
      { key: 'name', header: 'الاسم', width: 25 },
      { key: 'phone', header: 'الهاتف', width: 15 },
      { key: 'email', header: 'Email', width: 25 },
      { key: 'address', header: 'العنوان', width: 35 },
      { key: 'area', header: 'Area', width: 18 },
      { key: 'installer', header: 'فنّي التركيب', width: 20 },
      { key: 'profile', header: 'Profile', width: 15 },
      { key: 'subscriptionType', header: 'نوع الاشتراك', width: 15 },
      { key: 'status', header: 'Status', width: 12 },
      { key: 'ipAddress', header: 'IP Address', width: 15 },
      { key: 'macAddress', header: 'MAC Address', width: 18 },
      { key: 'billingDay', header: 'يوم الفوترة', width: 12 },
      { key: 'expiredAt', header: 'Expired', width: 15 },
      { key: 'comment', header: 'ملاحظات', width: 25 },
      { key: 'router', header: 'Router', width: 15 },
      { key: 'latitude', header: 'Latitude', width: 14 },
      { key: 'longitude', header: 'Longitude', width: 14 },
      { key: 'createdAt', header: 'Created', width: 15 }
    ];

    const data = users.map((u, idx) => ({
      no: idx + 1,
      customerId: (u as any).customerId || '',
      username: u.username,
      password: includePassword ? (u.password || '') : '',
      name: u.name,
      phone: u.phone,
      email: u.email || '',
      address: u.address || '',
      area: (u as any).area?.name || '',
      installer: installerLabel(u.installer),
      profile: u.profile?.name || 'بدون باقة',
      subscriptionType: u.subscriptionType || 'POSTPAID',
      status: u.status === 'active' ? 'نشط' : u.status === 'isolated' ? 'معزول' : u.status === 'blocked' ? 'Block' : 'Stop',
      ipAddress: u.ipAddress || '',
      macAddress: (u as any).macAddress || '',
      billingDay: u.billingDay?.toString() || '',
      expiredAt: u.expiredAt ? formatDateExport(u.expiredAt) : '',
      comment: (u as any).comment || '',
      router: u.router?.name || 'Global',
      latitude: u.latitude?.toString() || '',
      longitude: u.longitude?.toString() || '',
      createdAt: formatDateExport(u.createdAt)
    }));

    const excelBuffer = await generateExcelBuffer(data, columns, 'PPPoE Users');

    const filename = `PPPoE-Users-${new Date().toISOString().split('T')[0]}.xlsx`;
    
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
