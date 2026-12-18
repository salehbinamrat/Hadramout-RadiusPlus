import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { generateExcelBuffer } from '@/lib/utils/export';
import { requirePermission } from '@/server/middleware/api-auth';
import { formatWIB } from '@/lib/timezone';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';

export async function GET(req: NextRequest) {
  const auth = await requirePermission('customers.view');
  if (!auth.authorized) {
    return auth.response;
  }

  const limited = await rateLimit(req, RateLimitPresets.strict);
  if (limited) {
    return NextResponse.json({ error: 'طلبات تصدير كثيرة جدًا، يرجى المحاولة لاحقًا' }, { status: 429 });
  }

  try {
    const operatorScope = await resolveSessionOperatorScope(auth.session);
    const { searchParams } = new URL(req.url);
    const page = Math.max(parseInt(searchParams.get('page') || '1', 10), 1);
    const requestedLimit = Math.max(parseInt(searchParams.get('limit') || '5000', 10), 1);
    const limit = Math.min(requestedLimit, 5000);
    const skip = (page - 1) * limit;

    const allowedRouterIds = operatorScope.allowedRouterIds;
    const where =
      allowedRouterIds === null
        ? {}
        : {
            pppoeUsers: {
              some: {
                routerId: { in: allowedRouterIds },
              },
            },
          };

    const customers =
      allowedRouterIds !== null && allowedRouterIds.length === 0
        ? []
        : await (prisma as any).pppoeCustomer.findMany({
            where,
            skip,
            take: limit,
            include: {
              _count: { select: { pppoeUsers: true } },
            },
            orderBy: { createdAt: 'desc' },
          });

    const columns = [
      { key: 'no', header: 'م', width: 6 },
      { key: 'customerId', header: 'معرّف المشترك', width: 16 },
      { key: 'name', header: 'الاسم', width: 28 },
      { key: 'phone', header: 'الهاتف', width: 18 },
      { key: 'email', header: 'البريد الإلكتروني', width: 28 },
      { key: 'address', header: 'العنوان', width: 36 },
      { key: 'idCardNumber', header: 'رقم الهوية', width: 20 },
      { key: 'pppoeCount', header: 'عدد اشتراكات PPPoE', width: 18 },
      { key: 'status', header: 'الحالة', width: 12 },
      { key: 'createdAt', header: 'تاريخ التسجيل', width: 18 },
    ];

    const data = customers.map((c: any, idx: number) => ({
      no: skip + idx + 1,
      customerId: c.customerId,
      name: c.name,
      phone: c.phone,
      email: c.email || '',
      address: c.address || '',
      idCardNumber: c.idCardNumber || '',
      pppoeCount: c._count?.pppoeUsers ?? 0,
      status: c.isActive ? 'نشط' : 'غير نشط',
      createdAt: formatWIB(new Date(c.createdAt)),
    }));

    const buffer = await generateExcelBuffer(data, columns, 'بيانات المشتركين');
    const filename = `Hadramout-Customers-${new Date().toISOString().split('T')[0]}.xlsx`;

    return new NextResponse(Buffer.from(buffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Export-Page': String(page),
        'X-Export-Limit': String(limit),
        'X-Export-Count': String(customers.length),
      },
    });
  } catch (error) {
    console.error('Customer export error:', error);
    return NextResponse.json({ error: 'فشل تصدير بيانات المشتركين' }, { status: 500 });
  }
}
