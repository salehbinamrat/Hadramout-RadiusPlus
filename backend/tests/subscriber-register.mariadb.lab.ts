/** From backend on a disposable migrated local phase5b_b08 database:
 * V24_DISPOSABLE_DB=yes pnpm exec vitest run --config tests/subscriber-register.lab.config.ts
 * Account roles are read from the database. No router or outbound provider is contacted.
 */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { GET as list } from '@/app/api/pppoe/users/route';
import { GET as countInvoices } from '@/app/api/invoices/counts/route';
import { GET as online } from '@/app/api/pppoe/users/online-status/route';
import { GET as detail } from '@/app/api/pppoe/users/[id]/route';
import { GET as activity } from '@/app/api/pppoe/users/[id]/activity/route';
import { GET as billing } from '@/app/api/pppoe/users/[id]/billing/route';
import { GET as exportUsers } from '@/app/api/pppoe/users/export/route';
import { parseAdenMonthRange } from '@/server/finance/aden-period';

const counters = vi.hoisted(() => ({ sql: 0, invoices: true }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/db/client', async () => {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  prisma.$on('query', () => { counters.sql++; });
  return { prisma };
});
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (key: string) => key === 'invoices.view' && !counters.invoices
    ? { authorized: false, response: new Response(null, { status: 403 }) }
    : { authorized: true, userId: admin, session: { user: { id: admin } } },
  checkPermission: () => counters.invoices
    ? { authorized: true } : { authorized: false, response: new Response(null, { status: 403 }) },
}));
const polls: string[] = [];
const live = new Map<string, string[]>();
async function readRouter(routerId: string) {
  polls.push(routerId);
  return new Set(live.get(routerId) ?? (routerId === id(1) ? [id(51)] : []));
}
vi.mock('@/server/services/mikrotik/ppp-secret.service', () => ({
  listPppActive: readRouter,
  batchListPppActive: async (ids: string[]) => new Set((await Promise.all(ids.map(readRouter))).flatMap(names => [...names])),
}));
vi.mock('@/server/services/activity-log.service', () => ({ logActivity: vi.fn() }));
vi.mock('@/server/cache/redis', () => ({}));

const admin = crypto.randomUUID();
const tag = crypto.randomUUID();
const id = (n: number) => tag + String(n).padStart(4, '0');
const url = 'http://localhost/api/pppoe/users';
const request = (q: string) => new NextRequest(url + q);
const reqId = (n: number) => ({ params: Promise.resolve({ id: id(n) }) });
const query = (q = '') => list(request('?sortBy=username&sortOrder=asc&limit=50&includeDebt=1' + q));
const rows = async (q = '') => {
  const response = await query(q);
  expect(response.status).toBe(200);
  return response.json();
};
let ready = false;
beforeAll(async () => {
  const local = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || local.hostname !== '127.0.0.1' || local.search ||
      local.pathname !== '/phase5b_b08') throw new Error('A local disposable subscriber database is required');
  const period = parseAdenMonthRange(null);
  if (!period.valid) throw new Error('Invalid calendar');
  const at = period.startUtc;
  const before = new Date(+at - 1);
  ready = true;
  await db.adminUser.create({ data: { id: admin, username: admin, password: 'fixture', name: admin, role: 'SUPER_ADMIN' } });
  await db.router.createMany({ data: [1, 2].map(n => ({
    id: id(n), name: id(n), shortname: id(n), nasname: '192.0.2.' + n, ipAddress: '192.0.2.' + n,
    secret: 'synthetic', password: 'hidden',
  })) });
  await db.pppoeUser.createMany({ data: Array.from({ length: 100 }, (_, i) => ({
    id: id(i + 1), username: id(i + 1), password: 'fixture', phone: '', name: id(i + 1),
    createdAt: i % 2 ? at : before, routerId: i === 54 ? null : id(i < 60 ? 1 : 2),
  })) });
  await db.pppoeUser.update({ where: { id: id(25) }, data: { name: 'Edited name' } });
  await db.invoice.createMany({ data: Array.from({ length: 23 }, (_, i) => ({
    id: id(201 + i), invoiceNumber: id(201 + i), userId: id(51), amount: 100 + i, dueDate: before,
    invoiceType: i < 4 ? 'RENEWAL' as const : 'TOPUP' as const,
    status: i === 0 ? 'OVERDUE' as const : i === 1 ? 'PENDING' as const : 'PAID' as const,
    createdAt: i < 2 ? before : at, paidAt: i < 2 ? null : i === 2 ? before : at,
  })) });
});
afterAll(async () => {
  if (ready) {
    await db.invoice.deleteMany({ where: { id: { startsWith: tag } } });
    await db.pppoeUser.deleteMany({ where: { id: { startsWith: tag } } });
    await db.router.deleteMany({ where: { id: { startsWith: tag } } });
    await db.adminUser.deleteMany({ where: { id: admin } });
  }
  await db.$disconnect();
});

test('two pages of fifty, including outstanding invoice counts, twenty measured loads', async () => {
  const times: number[] = [], queries: number[] = [], sizes: number[] = [];
  let failures = 0;
  for (let i = 0; i < 22; i++) {
    counters.sql = 0;
    const start = performance.now();
    try {
      const result = await rows('&page=' + (1 + i % 2));
      let bytes = Buffer.byteLength(JSON.stringify(result));
      expect(result.users.length).toBe(50);
      if (!result.invoiceCounts) {
        const ids = result.users.map((row: { id: string }) => row.id).join(',');
        const response = await countInvoices(new NextRequest('http://localhost/api/invoices/counts?userIds=' + ids));
        expect(response.status).toBe(200);
        bytes += Buffer.byteLength(await response.text());
      }
      if (i >= 2) {
        times.push(performance.now() - start);
        queries.push(counters.sql);
        sizes.push(bytes);
      }
    } catch { failures++; }
  }
  const p95 = (values: number[]) => values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
  console.info(JSON.stringify({ loads: times.length, p95ms: Number(p95(times)?.toFixed(2)), p95SQL: p95(queries), p95Bytes: p95(sizes), failures }));
  expect(failures).toBe(0);
});

test('the debtor and online subscriber in position 51 remain visible under server filters', async () => {
  const debtors = await rows('&paymentStatus=unpaid');
  expect(debtors.total).toBe(1);
  expect(debtors.users.map((u: { id: string }) => u.id)).toEqual([id(51)]);
  expect(debtors.invoiceCounts[id(51)]).toBe(2);
  expect((await rows('&paymentStatus=paid')).total).toBe(99);
  expect((await rows('&session=online')).users.map((u: { id: string }) => u.id)).toEqual([id(51)]);
  expect((await rows('&session=offline')).total).toBe(99);
  expect((await rows('&session=offline&paymentStatus=unpaid')).total).toBe(0);
  expect((await rows('&routerId=global')).users.map((u: { id: string }) => u.id)).toEqual([id(55)]);
});

test('registration and paid renewal events stay constant when paging, independent of profile edits', async () => {
  const first = await rows('&page=1');
  const second = await rows('&page=2');
  expect(first.summary).toMatchObject({ total: 100, registrationsThisMonth: 50, renewalsThisMonth: 1 });
  expect(second.summary).toEqual(first.summary);
  expect((await rows('&routerId=' + id(2))).summary).toMatchObject({ total: 40, registrationsThisMonth: 20, renewalsThisMonth: 0 });
});

test('the billing preview includes every debt and exposes the same oldest invoice as the reminder', async () => {
  const response = await billing(request('/' + id(51) + '/billing'), reqId(51));
  expect(response.status).toBe(200);
  const bill = await response.json();
  expect(bill.invoices).toHaveLength(20);
  expect(bill.invoices.every((row: { status: string }) => row.status === 'PAID')).toBe(true);
  expect(bill).toMatchObject({ total: 23, unpaidCount: 2, unpaidAmount: 201, oldestUnpaid: { id: id(201), invoiceNumber: id(201) } });
  const summary = await (await detail(request('/' + id(51)), reqId(51))).json();
  expect(summary.user.router.password).toBeUndefined();
  expect(summary.user.router.secret).toBeUndefined();
  const result = await exportUsers(request('/export?format=pdf&session=online&paymentStatus=unpaid'));
  expect(result.status).toBe(200);
  expect((await result.json()).pdfData.rows).toHaveLength(1);
});

test('invoice permission is required for both the filter and the count', async () => {
  counters.invoices = false;
  try {
    expect((await list(request('?paymentStatus=unpaid'))).status).toBe(403);
    expect((await query()).status).toBe(403);
    expect((await billing(request('/billing'), reqId(51))).status).toBe(403);
    expect((await (await list(request('?limit=50'))).json()).invoiceCounts).toBeUndefined();
    expect((await exportUsers(request('/export?format=pdf&paymentStatus=paid'))).status).toBe(403);
  } finally { counters.invoices = true; }
});

test('router reassignment is respected by detail, billing, activity, live status and debt counts', async () => {
  await db.adminUser.update({ where: { id: admin }, data: { role: 'COLLECTOR', collectorRouterIds: [id(2)] } });
  try {
    const page = await rows();
    expect(page.total).toBe(40);
    expect(page.invoiceCounts).toEqual({});
    expect(page.summary.renewalsThisMonth).toBe(0);
    expect((await query('&routerId=global')).status).toBe(403);
    expect((await query('&routerId=' + id(1))).status).toBe(403);
    expect((await detail(request('/' + id(51)), reqId(51))).status).toBe(404);
    expect((await billing(request('/billing'), reqId(51))).status).toBe(404);
    expect((await activity(request('/activity'), reqId(51))).status).toBe(404);
    expect((await (await online(request('/online-status?usernames=' + id(51)))).json()).total).toBe(0);
    expect((await (await countInvoices(request('?userIds=' + id(51)))).json()).counts).toEqual({});
  } finally {
    await db.adminUser.update({ where: { id: admin }, data: { role: 'SUPER_ADMIN' } });
  }
});

test('a moved login exposes only the assigned NAS to the current branch, before limiting history', async () => {
  // A former router still reports a newer open session for the same login.
  const username = id(50);
  const current = '192.0.2.1', previous = '192.0.2.2';
  const read = async () => {
    const info = await detail(request('/' + username), reqId(50));
    const sessions = await activity(request('/activity?type=sessions&limit=1'), reqId(50));
    expect([info.status, sessions.status]).toEqual([200, 200]);
    return { ...(await info.json()), sessions: (await sessions.json()).data };
  };
  try {
    await db.radacct.createMany({ data: [current, previous].map((nasipaddress, n) => ({
      username, nasipaddress, acctsessionid: id(800 + n), acctuniqueid: crypto.randomUUID().replaceAll('-', ''),
      acctstarttime: new Date(Date.UTC(2026, 0, 1 + n)), acctterminatecause: '',
      calledstationid: '', callingstationid: '', framedipaddress: '198.51.100.' + (n + 1),
    })) });
    expect((await read()).activeSession.nasipaddress).toBe(previous); // Global view is unchanged.
    await db.adminUser.update({ where: { id: admin }, data: { role: 'COLLECTOR', collectorRouterIds: [id(1)] } });
    const scoped = await read();
    expect(scoped.activeSession.nasipaddress).toBe(current);
    expect(scoped.sessions.map((s: { nasIp: string }) => s.nasIp)).toEqual([current]);
    await db.radacct.updateMany({ where: { username, nasipaddress: current }, data: { acctstoptime: new Date() } });
    const closed = await read();
    expect(closed.activeSession).toBeNull();
    expect(closed.user.isOnline).toBe(false);
    expect(closed.sessions[0].nasIp).toBe(current);
    // Address reuse outside this operator's scope must not confer ownership.
    await db.router.update({ where: { id: id(2) }, data: { ipAddress: current } });
    expect((await read()).sessions).toEqual([]);
  } finally {
    await db.radacct.deleteMany({ where: { username } });
    await db.router.update({ where: { id: id(2) }, data: { ipAddress: previous } });
    await db.adminUser.update({ where: { id: admin }, data: { role: 'SUPER_ADMIN', collectorRouterIds: [] } });
  }
});

const asCollector = async (...routers: number[]) => {
  await db.adminUser.update({ where: { id: admin }, data: { role: 'COLLECTOR', collectorRouterIds: routers.map(id) } });
};
const restoreGlobal = async () => {
  await db.adminUser.update({ where: { id: admin }, data: { role: 'SUPER_ADMIN', collectorRouterIds: [], areaId: null } });
  live.clear();
  polls.length = 0;
};
async function poll(...numbers: number[]) {
  const reply = await online(request('/online-status?usernames=' + numbers.map(id).join(',')));
  expect(reply.status).toBe(200);
  return (await reply.json()).online.sort();
}
const accounting = (n: number, address: string) => ({
  username: id(n), nasipaddress: address, acctsessionid: id(900 + n), acctuniqueid: crypto.randomUUID().replaceAll('-', ''),
  acctstarttime: new Date(), acctterminatecause: '', calledstationid: '', callingstationid: '', framedipaddress: '198.51.100.5',
});

test('a session on the previous router cannot mark the subscriber online in a branch list, poll, filter or export', async () => {
  const username = id(61);
  try {
    await db.radacct.create({ data: accounting(61, '192.0.2.2') });
    expect(await poll(61)).toEqual([username]);
    await db.pppoeUser.update({ where: { id: username }, data: { routerId: id(1) } });
    expect(await poll(61)).toEqual([username]); // Unfiltered administrator still sees accounting across routers.
    const match = '&search=' + username;
    const filtered = await online(request('/online-status?usernames=' + username + '&routerId=' + id(1)));
    expect(filtered.headers.get('cache-control')).toContain('no-store');
    expect((await filtered.json()).online).toEqual([]);
    expect((await rows(match + '&routerId=' + id(1))).users[0].isOnline).toBe(false);
    await asCollector(1);
    polls.length = 0;
    expect((await (await detail(request('/' + username), reqId(61))).json()).user.isOnline).toBe(false);
    expect((await rows(match)).users[0].isOnline).toBe(false);
    expect(await poll(61)).toEqual([]);
    expect((await rows(match + '&session=online')).total).toBe(0);
    expect((await rows(match + '&session=offline')).total).toBe(1);
    for (const [state, size] of [['online', 0], ['offline', 1]] as const) {
      const response = await exportUsers(request('/export?format=pdf&session=' + state + match));
      expect(response.status).toBe(200);
      expect((await response.json()).pdfData.rows).toHaveLength(size);
    }
    expect(polls.length).toBeGreaterThan(0);
    expect(polls.every(router => router === id(1))).toBe(true);
  } finally {
    await db.radacct.deleteMany({ where: { username } });
    await db.pppoeUser.update({ where: { id: username }, data: { routerId: id(2) } });
    await restoreGlobal();
  }
});

test('each subscriber must match its own NAS or live router even when both routers are visible', async () => {
  const names = [49, 50, 61, 62].map(id);
  try {
    await asCollector(1, 2);
    await db.router.update({ where: { id: id(1) }, data: { ipAddress: '192.0.2.11' } });
    await db.radacct.createMany({ data: [accounting(49, '192.0.2.2'), accounting(50, '192.0.2.11'),
      accounting(61, '192.0.2.1'), accounting(62, '192.0.2.2')] });
    polls.length = 0;
    expect(await poll(49, 50, 61, 62)).toEqual([id(50), id(62)]);
    expect(polls.sort()).toEqual([id(1),id(2)]);
    polls.length = 0;
    expect(await poll(50, 62)).toEqual([id(50),id(62)]);
    expect(polls).toEqual([]);
    await db.router.update({ where: { id: id(2) }, data: { ipAddress: '192.0.2.11' } });
    await asCollector(1);
    expect(await poll(50)).toEqual([]);
    expect(polls).toEqual([]);
  } finally {
    await db.radacct.deleteMany({ where: { username: { in: names } } });
    for (const n of [1,2]) await db.router.update({ where: { id: id(n) }, data: { ipAddress: '192.0.2.' + n } });
    await restoreGlobal();
  }
});

test('live replies are joined by router, with local authentication, stopped users and ambiguous endpoints', async () => {
  try {
    await asCollector(1, 2);
    await db.router.update({ where: { id: id(1) }, data: { authMode: 'local' } });
    live.set(id(1), [id(61), id(49), id(50)]);
    live.set(id(2), [id(48), id(62)]);
    await db.pppoeUser.update({ where: { id: id(49) }, data: { status: 'stop' } });
    expect(await poll(48, 49, 50, 61, 62)).toEqual([id(50), id(62)]);
    expect((await rows('&session=online')).users.map((u: {id: string}) => u.id)).toEqual([id(50),id(62)]);
    await db.router.update({ where: { id: id(2) }, data: { ipAddress: '192.0.2.1', isActive: false } });
    polls.length = 0;
    expect(await poll(50, 62)).toEqual([]);
    expect((await (await detail(request('/' + id(50)), reqId(50))).json()).user.isOnline).toBe(false);
    expect(polls).toEqual([]);
  } finally {
    await db.router.update({ where: { id: id(1) }, data: { authMode: 'radius' } });
    await db.router.update({ where: { id: id(2) }, data: { ipAddress: '192.0.2.2', isActive: true } });
    await db.pppoeUser.update({ where: { id: id(49) }, data: { status: 'active' } });
    await restoreGlobal();
  }
});

test('unassigned area subscriber cannot trigger fleet polling, and unscoped authentication stays unavailable', async () => {
  const username = id(55);
  const auth = () => activity(request('/activity?type=auth'), reqId(55));
  try {
    await db.pppoeArea.create({ data: { id: tag, name: tag } });
    await db.pppoeUser.update({ where: { id: username }, data: { areaId: tag } });
    await db.radpostauth.create({ data: { username, reply: 'Access-Accept', pass: 'fixture' } });
    const global = (await (await auth()).json()).data;
    expect(global).toHaveLength(1);
    expect(global[0].pass).toBeUndefined();
    live.set(id(2), [username]);
    expect(await poll(55)).toEqual([username]);
    await db.adminUser.update({ where: { id: admin }, data: { role: 'VIEWER', areaId: tag, collectorRouterIds: [] } });
    polls.length = 0;
    expect(await poll(55)).toEqual([]);
    expect(polls).toEqual([]);
    expect(await (await auth()).json()).toEqual({ success: true, data: [], unavailableReason: 'AUTH_NAS_UNVERIFIABLE' });
  } finally {
    await restoreGlobal();
    await db.radpostauth.deleteMany({ where: { username } });
    await db.pppoeUser.update({ where: { id: username }, data: { areaId: null } });
    await db.pppoeArea.deleteMany({ where: { id: tag } });
  }
});

test('restricted paging uses bounded queries for 99 assigned subscribers across two routers', async () => {
  const times: number[] = [], sql: number[] = [], heap: number[] = [];
  try {
    await asCollector(1, 2);
    for (let i = 0; i < 22; i++) {
      counters.sql = polls.length = 0;
      const start = performance.now();
      const page = await rows('&page=' + (1 + i % 2));
      const elapsed = performance.now() - start;
      expect(page.users.length).toBe(i % 2 ? 49 : 50);
      expect(page.total).toBe(99);
      expect(page.users.filter((u: {isOnline:boolean}) => u.isOnline).map((u: {id:string}) => u.id)).toEqual(i % 2 ? [id(51)] : []);
      expect(polls.length).toBe(i % 2 ? 2 : 1);
      if (i >= 2) {
        times.push(elapsed);
        sql.push(counters.sql);
        heap.push(process.memoryUsage().heapUsed / 1048576);
      }
    }
    const p95 = (values: number[]) => values.sort((a,b) => a-b)[Math.ceil(values.length * .95) - 1];
    console.info(JSON.stringify({ restrictedPages: times.length, p95ms: +p95(times).toFixed(2), p95SQL: p95(sql),
      peakSampleMiB: +Math.max(...heap).toFixed(2) }));
    expect(Math.max(...sql)).toBeLessThanOrEqual(14);
  } finally { await restoreGlobal(); }
});
