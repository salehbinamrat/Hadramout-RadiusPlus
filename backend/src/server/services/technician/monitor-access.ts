import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { verifyTechnician } from '@/server/auth/technician-auth';
import { buildOperatorScope } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { getConnectivitySnapshot, type ConnectivitySnapshot } from './connectivity.service';

const headers = { 'Cache-Control': 'private, no-store' };
const deny = (status: number, error: string) => NextResponse.json({ error }, { status, headers });

/** Renew the assignment on every request, including polls and later pages. */
export async function monitorAccess(req: NextRequest) {
  const tech = await verifyTechnician(req);
  if (!tech) return deny(401, 'انتهت الجلسة. سجّل الدخول مجددًا.');
  const where: Prisma.pppoeUserWhereInput = {};
  if (tech.isAdminUser) {
    const row = await prisma.adminUser.findUnique({
      where: { id: tech.id },
      select: { id: true, role: true, isActive: true, areaId: true, collectorRouterIds: true, area: { select: { isActive: true } } },
    });
    if (!row?.isActive || row.role !== 'TECHNICIAN') return deny(403, 'صلاحية المراقبة غير متاحة.');
    const scope = buildOperatorScope(row);
    if (scope.isDenied || (row.areaId && !row.area?.isActive)) return deny(403, 'اطلب ربط حساب الفني بمنطقة عمل أو راوتر نشط.');
    if (scope.allowedAreaId) where.areaId = scope.allowedAreaId;
    if (scope.allowedRouterIds?.length) where.routerId = { in: scope.allowedRouterIds };
  } else {
    const areas = await prisma.technicianArea.findMany({
      where: { technicianId: tech.id, area: { isActive: true } }, select: { areaId: true },
    });
    if (!areas.length) return deny(403, 'اطلب ربط حساب الفني بمنطقة عمل نشطة.');
    where.areaId = { in: areas.map(a => a.areaId) };
  }
  const p = new URL(req.url).searchParams;
  const rawPage = p.get('page') ?? '1', rawLimit = p.get('limit') ?? '50';
  const search = (p.get('search') ?? '').trim();
  const routerId = p.get('routerId') || '';
  const source = p.get('source') || '';
  const state = p.get('state') || 'all';
  const view = p.get('view') || 'all';
  if (['page','limit','search','routerId','source','state','view','areaId'].some(k => p.getAll(k).length > 1) ||
      !/^[1-9]\d{0,6}$/.test(rawPage) || !/^[1-9]\d{0,2}$/.test(rawLimit) ||
      search.length > 191 || routerId.length > 191 || !['','radius','mikrotik'].includes(source) ||
      (state !== 'all' && state !== 'offline' && state !== 'unknown') ||
      !['all','summary','online','isolated'].includes(view)) {
    return deny(400, 'تحقّق من مرشحات المراقبة ورقم الصفحة.');
  }
  const areaId = p.get('areaId');
  if (areaId) where.AND = [{ areaId }];
  const snap = await getConnectivitySnapshot(where, routerId);
  if (!snap) return deny(403, 'الراوتر المحدد خارج نطاق المراقبة.');
  return { snap, search, source, state: state as 'all' | 'offline' | 'unknown', view,
    page: Number(rawPage), limit: Math.min(Number(rawLimit), 200) };
}

type RequestData = Exclude<Awaited<ReturnType<typeof monitorAccess>>, NextResponse>;
export function pageInfo(q: Pick<RequestData, 'page' | 'limit'>, total: number) {
  const totalPages = Math.ceil(total / q.limit);
  return { total, totalPages, page: Math.min(q.page, totalPages || 1), limit: q.limit };
}

/** Prisma's contains maps to LIKE. Treat %, _ and backslash as typed text. */
export function customerSearch(search: string, snap?: ConnectivitySnapshot): Prisma.pppoeUserWhereInput {
  if (!search) return {};
  const contains = search.replace(/[\\%_]/g, '\\$&');
  const or: Prisma.pppoeUserWhereInput[] = [
    { name: { contains } }, { username: { contains } }, { phone: { contains } },
    { customerId: { contains } }, { address: { contains } }, { ipAddress: { contains } },
  ];
  if (snap) {
    const needle = search.toLowerCase();
    const matches = [...snap.sessions.values()].filter(s => [s.ip, s.mac].some(v => v?.toLowerCase().includes(needle)));
    if (matches.length) or.push({ username: { in: matches.map(s => s.username) } });
  }
  return { OR: or };
}

export function onlineWhere(q: RequestData): Prisma.pppoeUserWhereInput {
  const sessions = [...q.snap.sessions.values()].filter(s => !q.source || s.source === q.source);
  return { AND: [q.snap.where, { username: { in: sessions.map(s => s.username) } }, customerSearch(q.search, q.snap)] };
}
