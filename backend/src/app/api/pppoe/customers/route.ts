import { yemenMobile, yemenPhoneVariants } from '@/lib/yemen-phone';
import { type NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, type OperatorScope } from '@/server/auth/tenant-scope';
import { onlineRouterSelect, subscriberRouterEvidence, type SubscriberRouter } from '@/server/services/radius/access-policy';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';

function generateCustomerId(prefix = ''): string {
  return prefix + Math.floor(10000000 + Math.random() * 90000000).toString();
}

function generateId(): string {
  return Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
}

const customerFields = {
  id: true, customerId: true, name: true, phone: true, email: true, address: true,
  isActive: true, areaId: true, createdAt: true, updatedAt: true,
} as const;

function json(body: unknown, init?: { status: number }) {
  return NextResponse.json(body, { ...init, headers: { 'Cache-Control': 'private, no-store' } });
}

const denied = () => json({ error: 'Forbidden' }, { status: 403 });
const missing = () => json({ error: 'Not found' }, { status: 404 });

function customerScope(scope: OperatorScope) {
  const users = buildPppoeScopeWhere(scope);
  if (!users.allowed) return null;
  const links: Prisma.pppoeUserWhereInput = users.where;
  const routers = scope.allowedRouterIds ?? [];
  const visible: Prisma.pppoeCustomerWhereInput = {
    ...(scope.allowedAreaId && { areaId: scope.allowedAreaId }),
    ...(routers.length > 0 && { pppoeUsers: { some: links } }),
  };
  // A shared identity may be read through a visible account but never edited across scopes.
  // Explicit nulls matter here: SQL NOT IN alone would not catch unassigned subscriptions.
  const outside: Prisma.pppoeUserWhereInput[] = [];
  if (routers.length) outside.push({ routerId: null }, { routerId: { notIn: routers } });
  if (scope.allowedAreaId) outside.push({ areaId: null }, { areaId: { not: scope.allowedAreaId } });
  const editable: Prisma.pppoeCustomerWhereInput = outside.length
    ? { AND: [visible, { pppoeUsers: { none: { OR: outside } } }] } : visible;
  return { visible, editable, links };
}

// Retain accounting-only status. A scoped session must match its subscriber's unambiguous NAS.
async function activeUsers(users: { username: string; router: SubscriberRouter | null }[], global: boolean) {
  const online = new Set<string>();
  if (!users.length) return online;
  const names = users.map(u => u.username);
  if (global) {
    const rows = await prisma.radacct.findMany({
      where: { username: { in: names }, acctstoptime: null },
      select: { username: true }, distinct: ['username'],
    });
    for (const row of rows) online.add(row.username);
    return online;
  }
  const evidence = await subscriberRouterEvidence(prisma, users.flatMap(u => u.router ? [u.router] : []));
  const addresses = new Map<string, string[]>();
  for (const user of users) {
    const allowed = user.router && evidence.get(user.router.id)?.addresses;
    if (allowed?.length) addresses.set(user.username, allowed);
  }
  if (!addresses.size) return online;
  const rows = await prisma.radacct.findMany({
    where: {
      username: { in: [...addresses.keys()] }, acctstoptime: null,
      nasipaddress: { in: [...new Set([...addresses.values()].flat())] },
    },
    select: { username: true, nasipaddress: true },
  });
  for (const row of rows) if (addresses.get(row.username)?.includes(row.nasipaddress)) online.add(row.username);
  return online;
}

export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const scope = await resolveSessionOperatorScope(authCheck.session);
    const filter = customerScope(scope);
    if (!filter) return denied();
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search') || '';
    const status = searchParams.get('status');
    const id = searchParams.get('id');

    if (id) {
      const customer = await prisma.pppoeCustomer.findFirst({
        where: { id, ...filter.visible },
        select: {
          ...customerFields,
          pppoeUsers: {
            where: filter.links,
            select: {
              id: true, username: true, status: true, customerId: true, expiredAt: true,
              profile: { select: { name: true, downloadSpeed: true, uploadSpeed: true } },
            },
            orderBy: { createdAt: 'desc' },
          },
        },
      });
      return customer ? json({ customer }) : missing();
    }

    const where: Prisma.pppoeCustomerWhereInput = { ...filter.visible };
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { phone: { contains: search } },
        { email: { contains: search } },
        { customerId: { contains: search } },
      ];
    }
    if (status === 'active') where.isActive = true;
    if (status === 'inactive') where.isActive = false;

    const customers = await prisma.pppoeCustomer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        ...customerFields,
        area: { select: { id: true, name: true } },
        pppoeUsers: {
          where: filter.links,
          select: { username: true, router: { select: onlineRouterSelect } },
        },
      },
    });
    const active = await activeUsers(customers.flatMap(c => c.pppoeUsers), scope.isGlobal);
    const enriched = customers.map(({ pppoeUsers, ...customer }) => {
      const accounts = pppoeUsers.map(({ username }) => ({ username }));
      const onlineCount = accounts.filter(u => active.has(u.username)).length;
      const sessionStatus = !onlineCount ? 'offline' : onlineCount === accounts.length ? 'online' : 'partial';
      return {
        ...customer, pppoeUsers: accounts, _count: { pppoeUsers: accounts.length }, sessionStatus, onlineCount,
      };
    });
    const session = searchParams.get('session');
    return json({ customers: enriched.filter(c => session === 'online' ? c.onlineCount > 0 :
      session === 'offline' ? c.onlineCount === 0 : true) });
  } catch {
    return json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST - Create customer
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('customers.create');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const scope = await resolveSessionOperatorScope(authCheck.session);
    // A standalone identity has no linked subscription establishing router ownership.
    if (scope.isDenied || scope.allowedRouterIds?.length || (!scope.isGlobal && !scope.allowedAreaId)) return denied();
    const body = await request.json();
    const { name, phone: inputPhone, email, address, idCardNumber, customerId: providedId, areaId } = body;

    if (scope.allowedAreaId && areaId !== undefined && areaId !== scope.allowedAreaId) return denied();
    const digits = yemenMobile(inputPhone);
    if (!digits) return json({ error: 'رقم الجوال اليمني غير صحيح' }, { status: 400 });
    const phone = '+' + digits;
    if (!name || !phone) {
      return json({ error: 'الاسم ورقم الهاتف مطلوبان' }, { status: 400 });
    }

    const existing = await prisma.pppoeCustomer.findFirst({ where: { phone: { in: yemenPhoneVariants(phone) } }, select: { id: true } });
    if (existing) {
      return json({ error: 'رقم الهاتف مسجل مسبقاً' }, { status: 409 });
    }

    // Ensure unique customerId (with company prefix if not explicitly provided)
    const co = await prisma.company.findFirst({ select: { customerIdPrefix: true } });
    const prefix = (co as any)?.customerIdPrefix?.trim() || '';
    let customerId = providedId || generateCustomerId(prefix);
    let tries = 0;
    while (tries < 10) {
      const dup = await prisma.pppoeCustomer.findUnique({ where: { customerId }, select: { id: true } });
      if (!dup) break;
      customerId = generateCustomerId(prefix);
      tries++;
    }

    const customer = await prisma.pppoeCustomer.create({
      select: customerFields,
      data: {
        id: generateId(),
        customerId,
        name: name.trim(),
        phone: phone.trim(),
        email: email?.trim() || null,
        address: address?.trim() || null,
        idCardNumber: idCardNumber?.trim() || null,
        areaId: scope.allowedAreaId || areaId || null,
        isActive: true,
      },
    });

    return json({ success: true, customer }, { status: 201 });
  } catch {
    return json({ error: 'Internal server error' }, { status: 500 });
  }
}

// PUT - Update customer
export async function PUT(request: NextRequest) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const body = await request.json();
    const { id, name, phone: inputPhone, email, address, idCardNumber, isActive, areaId } = body;
    if (typeof id !== 'string' || !id.trim()) return json({ error: 'Customer ID مطلوب' }, { status: 400 });
    const scope = await resolveSessionOperatorScope(authCheck.session);
    const filter = customerScope(scope);
    if (!filter) return denied();
    const current = await prisma.pppoeCustomer.findFirst({
      where: { id, ...filter.editable }, select: { areaId: true, updatedAt: true },
    });
    if (!current) return missing();
    if (!scope.isGlobal && areaId !== undefined && (areaId || null) !== current.areaId) return denied();

    const digits = yemenMobile(inputPhone);
    if (inputPhone && !digits) return json({ error: 'رقم الجوال اليمني غير صحيح' }, { status: 400 });
    const phone = digits ? '+' + digits : '';
    // Check phone duplicate (exclude self)
    if (phone) {
      const existing = await prisma.pppoeCustomer.findFirst({
        where: { phone: { in: yemenPhoneVariants(phone) }, NOT: { id } }, select: { id: true },
      });
      if (existing) return json({ error: 'رقم الهاتف مستخدم بالفعل لمشترك آخر' }, { status: 409 });
    }

    const customer = await prisma.pppoeCustomer.update({
      where: { id, updatedAt: current.updatedAt, AND: [filter.editable] },
      select: customerFields,
      data: {
        ...(name && { name: name.trim() }),
        ...(phone && { phone: phone.trim() }),
        ...(email !== undefined && { email: email?.trim() || null }),
        ...(address !== undefined && { address: address?.trim() || null }),
        ...(idCardNumber !== undefined && { idCardNumber: idCardNumber?.trim() || null }),
        ...(scope.isGlobal && areaId !== undefined && { areaId: areaId || null }),
        ...(isActive !== undefined && { isActive }),
      },
    });

    return json({ success: true, customer });
  } catch (error: any) {
    if (error?.code === 'P2025') return json({ error: 'Customer غير موجود' }, { status: 404 });
    return json({ error: 'Internal server error' }, { status: 500 });
  }
}

// DELETE - Delete customer
export async function DELETE(request: NextRequest) {
  const authCheck = await requirePermission('customers.delete');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return json({ error: 'Customer ID مطلوب' }, { status: 400 });

    const scope = await resolveSessionOperatorScope(authCheck.session);
    const filter = customerScope(scope);
    if (!filter) return denied();
    const customer = await prisma.pppoeCustomer.findFirst({
      where: { id, ...filter.editable },
      select: { updatedAt: true, _count: { select: { pppoeUsers: { where: filter.links } } } },
    });
    if (!customer) return missing();
    const userCount = customer._count.pppoeUsers;
    if (userCount > 0) {
      return json({
        error: `لدى المشترك ${userCount} اشتراك PPPoE نشط. يرجى حذف الاشتراكات أو نقلها أولاً.`,
      }, { status: 400 });
    }

    await prisma.pppoeCustomer.delete({
      where: { id, updatedAt: customer.updatedAt, AND: [filter.editable, { pppoeUsers: { none: {} } }] },
      select: { id: true },
    });
    return json({ success: true });
  } catch (error: any) {
    if (error?.code === 'P2025') return json({ error: 'Customer غير موجود' }, { status: 404 });
    return json({ error: 'Internal server error' }, { status: 500 });
  }
}
