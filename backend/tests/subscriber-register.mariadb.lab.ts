/** From backend on a disposable migrated local phase5b_b08 database:
 * V24_DISPOSABLE_DB=yes pnpm exec vitest run --config tests/subscriber-register.lab.config.ts
 * Account roles are read from the database. No router or outbound provider is contacted.
 */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { GET as list, PUT as edit, POST as create } from '@/app/api/pppoe/users/route';
import { GET as countInvoices } from '@/app/api/invoices/counts/route';
import { GET as online } from '@/app/api/pppoe/users/online-status/route';
import { GET as detail, PUT as editOne } from '@/app/api/pppoe/users/[id]/route';
import { GET as activity } from '@/app/api/pppoe/users/[id]/activity/route';
import { GET as billing } from '@/app/api/pppoe/users/[id]/billing/route';
import { GET as exportUsers } from '@/app/api/pppoe/users/export/route';
import { GET as reveal } from '@/app/api/pppoe/users/[id]/password/route';
import { GET as csv, POST as importCsv } from '@/app/api/pppoe/users/bulk/route';
import { GET as history, POST as promise, DELETE as cancelPromise } from '@/app/api/pppoe/users/[id]/promise/route';
import { GET as pending, POST as decide } from '@/app/api/pppoe/approvals/route';
import { parseAdenMonthRange } from '@/server/finance/aden-period';

const counters = vi.hoisted(() => ({ sql: 0, invoices: true, view: true, edit: true, afterRead: null as null | (() => Promise<void>) }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/db/client', async () => {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  prisma.$on('query', () => { counters.sql++; });
  return { prisma: prisma.$extends({ query: { pppoeUser: {
    async findFirst({ args, query }) {
      const result = await query(args);
      const change = counters.afterRead;
      counters.afterRead = null;
      if (change) await change();
      return result;
    },
  } } }) };
});
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (key: string) => (key === 'invoices.view' && !counters.invoices) || (key === 'customers.view' && !counters.view) || (key === 'customers.edit' && !counters.edit)
    ? { authorized: false, response: new Response(null, { status: 403 }) }
    : { authorized: true, userId: admin, session: { user: { id: admin, role: 'SUPER_ADMIN' } } },
  checkPermission: (_id: string, key: string) => (key === 'customers.edit' ? counters.edit : key === 'invoices.view' && counters.invoices)
    ? { authorized: true } : { authorized: false, response: new Response(null, { status: 403 }) },
}));
const unavailable = new Set<string>();
const polls: string[] = [];
const live = new Map<string, string[]>();
async function readRouter(routerId: string) {
  polls.push(routerId);
  if (unavailable.has(routerId)) throw Error('Test timeout');
  return new Set(live.get(routerId) ?? (routerId === id(1) ? [id(51)] : []));
}
vi.mock('@/server/services/mikrotik/ppp-secret.service', () => ({
  listPppActive: readRouter, shouldManagePppSecretForSuspend: () => false, shouldCreatePppSecret: () => ({ shouldCreate: false, disabled: true }),
  batchListPppActive: async (ids: string[]) => new Set((await Promise.all(ids.map(readRouter))).flatMap(names => [...names])),
}));
vi.mock('@/server/services/notifications/isolation-notice.service', () => ({ sendIsolationNotice: vi.fn(async () => ({})) }));
vi.mock('@/server/services/radius/coa.service', () => ({ sendDisconnectRequest: vi.fn() }));
vi.mock('@/server/services/radius/verified-disconnect', () => ({ disconnectSessions: async () => 0 }));
vi.mock('@/server/services/activity-log.service', () => ({ logActivity: vi.fn() }));
vi.mock('@/server/cache/redis', () => ({ CACHE_KEYS: { profiles: 'test' }, invalidateKey: vi.fn() }));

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

test('D24 an unavailable router is not a confirmed offline subscriber', async () => {
  unavailable.add(id(2));
  try {
    const match = '&routerId=' + id(2) + '&search=' + id(61);
    expect((await rows(match + '&session=offline')).total).toBe(0);
    const result = await rows(match + '&session=unknown');
    expect(result.total).toBe(1);
    expect(result.users[0]).toMatchObject({ id: id(61), sessionUnknown: true });
  } finally {
    unavailable.clear();
  }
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

const mutate = (body: unknown, method = 'PUT') => new NextRequest(url, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const file = (q = '') => csv(request('/bulk?type=export' + q));
const doc = { idCardNumber: 'doc-number', idCardPhoto: 'doc-photo', installationPhotos: ['installation'] };
const privateFields = ['password', 'fcmTokens', 'referralCode', ...Object.keys(doc)];

test('register and ordinary responses omit credentials, tokens and documents even for administrators', async () => {
  await db.pppoeUser.update({ where: { id: id(7) }, data: { ...doc, fcmTokens: 'push-token' } });
  const row = (await rows('&search=' + id(7))).users[0];
  expect(row.id).toBe(id(7));
  for (const key of privateFields) expect(row).not.toHaveProperty(key);
  const one = () => detail(request('/' + id(7) + '?includeDocuments=1'), reqId(7));
  const ordinary = (await (await detail(request(''), reqId(7))).json()).user;
  for (const key of privateFields) expect(ordinary).not.toHaveProperty(key);
  const global = (await (await one()).json()).user;
  expect(global).toMatchObject(doc);
  expect(global).not.toHaveProperty('password');
  try {
    await asCollector(1);
    counters.edit = false;
    const viewer = (await (await one()).json()).user;
    for (const key of privateFields) expect(viewer).not.toHaveProperty(key);
    counters.edit = true;
    expect((await (await one()).json()).user).toMatchObject(doc);
    expect((await detail(request(''), reqId(81))).status).toBe(404);
  } finally { counters.edit = true; await restoreGlobal(); }
});

test('CSV, PDF and workbook exports share credential and invoice permission boundaries', async () => {
  try {
    await asCollector(1);
    expect((await file('&includePassword=true')).status).toBe(403);
    for (const format of ['pdf', 'excel']) {
      expect((await exportUsers(request('/export?format=' + format + '&includePassword=true'))).status).toBe(403);
    }
    counters.invoices = false;
    for (const filter of ['paid', 'unpaid']) expect((await file('&paymentStatus=' + filter)).status).toBe(403);
    expect((await file('&paymentStatus=other')).status).toBe(400);
    expect((await file('&routerId=global')).status).toBe(403);
    const regular = await file();
    expect(regular.headers.get('Cache-Control')).toMatch(/no-store/);
    const body = await regular.text();
    expect(body).toContain(id(7));
    expect(body).not.toContain(id(81));
    expect(body).not.toContain('fixture');
    await restoreGlobal();
    expect(await (await file('&includePassword=true')).text()).toContain('fixture');
    expect(await (await exportUsers(request('/export?format=pdf&includePassword=true'))).text()).toContain('fixture');
  } finally { counters.invoices = true; await restoreGlobal(); }
});

test('both PUTs enforce current and target scope, reject nested writes, and preserve omitted documents', async () => {
  try {
    await asCollector(1);
    await db.pppoeArea.create({ data: { id: tag, name: tag } });
    await db.adminUser.update({ where: { id: admin }, data: { areaId: tag } });
    await db.pppoeUser.update({ where: { id: id(7) }, data: { areaId: tag, ...doc } });
    const put = (n: number, patch: object) => editOne(mutate(patch), reqId(n));
    expect((await edit(mutate({ id: id(81), comment: 'outside' }))).status).toBe(404);
    expect((await put(8, { comment: 'outside' })).status).toBe(404);
    expect((await put(7, { id: id(8) })).status).toBe(400);
    expect((await put(7, { password: { set: 'invalid' } })).status).toBe(400);
    expect((await edit(mutate({ id: id(7), routerId: { set: id(2) } }))).status).toBe(400);
    for (const patch of [{ routerId: id(2) }, { routerId: null }, { areaId: '' }, { areaId: null }]) {
      expect((await put(7, patch)).status).toBe(403);
      expect((await edit(mutate({ id: id(7), ...patch }))).status).toBe(403);
    }
    expect((await create(mutate({ profileId: 'x', routerId: id(1) }, 'POST'))).status).toBe(403);
    const saved = await put(7, { comment: 'edited' });
    expect(saved.status).toBe(200);
    const receipt = (await saved.json()).user;
    for (const key of privateFields) expect(receipt).not.toHaveProperty(key);
    expect(await db.pppoeUser.findUnique({ where: { id: id(7) } })).toMatchObject({
      ...doc, comment: 'edited', password: 'fixture', areaId: tag, routerId: id(1),
    });
    expect(await db.pppoeUser.count({ where: { comment: 'outside' } })).toBe(0);
  } finally {
    await restoreGlobal();
    await db.pppoeUser.update({ where: { id: id(7) }, data: { areaId: null } });
    await db.pppoeArea.deleteMany({ where: { id: tag } });
  }
});

test('pending registrations and both approval actions respect the current branch', async () => {
  try {
    await asCollector(1);
    await db.pppoeUser.updateMany({ where: { id: { in: [id(7), id(81)] } }, data: { approvalStatus: 'pending' } });
    counters.edit = false;
    const users = (await (await pending(request(''))).json()).users;
    expect(users.map((u: { id: string }) => u.id)).toEqual([id(7)]);
    for (const key of privateFields) expect(users[0]).not.toHaveProperty(key);
    counters.edit = true;
    for (const action of ['approve', 'reject']) {
      expect((await decide(mutate({ userId: id(81), action, reason: 'fixture' }, 'POST'))).status).toBe(404);
    }
    const reject = () => decide(mutate({ userId: id(7), action: 'reject', reason: 'fixture' }, 'POST'));
    const decisions = await Promise.all([reject(), reject()]);
    expect(decisions.map(r => r.status).sort()).toEqual([200, 409]);
    const receipt = (await decisions.find(r => r.ok)!.json()).user;
    expect(receipt.approvalStatus).toBe('rejected');
    for (const key of privateFields) expect(receipt).not.toHaveProperty(key);
  } finally { counters.edit = true; await restoreGlobal(); }
});

test('explicit reveal requires current active global role and view permission, and audits only the identifier', async () => {
  const read = (n = 8) => reveal(request('/' + id(n) + '/password'), reqId(n));
  try {
    const reply = await read();
    expect(reply.status).toBe(200);
    expect(reply.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await reply.json()).toEqual({ password: 'fixture' });
    expect((await read(150)).status).toBe(404);
    counters.view = false;
    for (const access of [read(), list(request('')), detail(request(''), reqId(8)), file(), exportUsers(request('/export')), pending(request(''))]) {
      expect((await access).status).toBe(403);
    }
    counters.view = true;
    await asCollector(1);
    expect((await read()).status).toBe(403);
    await restoreGlobal();
    await db.adminUser.update({ where: { id: admin }, data: { isActive: false } });
    expect((await read()).status).toBe(403);
    expect((await file('&includePassword=true')).status).toBe(403);
    expect((await edit(mutate({ id: id(8), comment: 'inactive' }))).status).toBe(403);
    const audit = await db.activityLog.findMany({ where: { userId: admin, action: 'VIEW_PPPOE_PASSWORD' } });
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0].metadata!)).toEqual({ subscriberId: id(8) });
    expect(JSON.stringify(audit)).not.toContain('fixture');
  } finally {
    counters.view = true;
    await db.adminUser.update({ where: { id: admin }, data: { isActive: true } });
    await restoreGlobal();
    await db.activityLog.deleteMany({ where: { userId: admin } });
  }
});

test('subscriber and operator moves during an edit are rechecked at commit', async () => {
  const userId = id(13);
  const save = () => editOne(mutate({ comment: 'stale' }), reqId(13));
  try {
    await asCollector(1);
    counters.afterRead = () => asCollector(2);
    expect((await save()).status).toBe(403);
    await asCollector(1);
    counters.afterRead = async () => {
      await db.pppoeUser.update({ where: { id: userId }, data: { routerId: id(2) } });
    };
    expect((await save()).status).toBe(409);
    expect(await db.pppoeUser.findUnique({ where: { id: userId } })).toMatchObject({ routerId: id(2), comment: null });
  } finally {
    counters.afterRead = null;
    await restoreGlobal();
    await db.pppoeUser.update({ where: { id: userId }, data: { routerId: id(1) } });
  }
});

test('a busy outbox rolls back the subscriber and RADIUS together, a retry preserves other NAS records', async () => {
  const username = id(14);
  const where = { entityType: 'pppoe_user', entityId: username };
  const change = () => edit(mutate({ id: username, password: 'replacement' }));
  try {
    await asCollector(1);
    await db.radcheck.createMany({ data: [id(1), id(2), null].map(nas_identifier => ({
      username, attribute: 'Cleartext-Password', op: ':=', value: 'old', nas_identifier,
    })) });
    const taskId = 'pppoe_user:' + username + ':reload_radius';
    await db.externalTask.create({ data: {
      ...where, id: taskId, operation: 'reload_radius', status: 'PROCESSING', payload: {},
    } });
    expect((await change()).status).toBe(409);
    expect((await db.pppoeUser.findUniqueOrThrow({ where: { id: username } })).password).toBe('fixture');
    expect(await db.radcheck.count({ where: { username, value: 'old' } })).toBe(3);
    await db.externalTask.update({ where: { id: taskId }, data: { status: 'SUCCESS' } });
    const result = await change();
    expect(result.status).toBe(200);
    expect(await result.text()).not.toContain('replacement');
    expect(await db.radcheck.count({ where: { username, value: 'old' } })).toBe(2);
    expect(await db.radcheck.count({ where: { username, nas_identifier: id(1), value: 'replacement' } })).toBe(1);
    expect(await db.externalTask.count({ where: { ...where, status: 'PENDING', operation: 'reload_radius' } })).toBe(1);
  } finally {
    await db.externalTask.deleteMany({ where });
    await db.radcheck.deleteMany({ where: { username } });
    await db.radusergroup.deleteMany({ where: { username } });
    await restoreGlobal();
  }
});

test('CSV imports keep the old password when omitted and cannot move, unblock or approve an account', async () => {
  const phone = '7' + '3'.repeat(8);
  const send = (records: string[]) => {
    const file = new FormData();
    file.set('file', new File([['username,name,phone,password,router,status', ...records].join('\n')], 'fixture.csv', { type: 'text/csv' }));
    return importCsv(new NextRequest(url + '/bulk', { method: 'POST', body: file }));
  };
  const record = (n: number, router = 1, state = 'active') => [id(n), 'Imported', phone, '', id(router), state].join(',');
  try {
    await asCollector(1, 2);
    await db.pppoeUser.update({ where: { id: id(18) }, data: { status: 'stop' } });
    await db.pppoeUser.update({ where: { id: id(7) }, data: { approvalStatus: 'pending' } });
    expect((await send([])).status).toBe(400);
    expect((await send(Array(1001).fill(record(20)))).status).toBe(400);
    const response = await send([record(17, 2), record(18), record(7), record(19, 1, 'blocked'), record(20)]);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.results).toMatchObject({ updated: 1, failed: 4 });
    expect(JSON.stringify(data)).not.toContain('fixture');
    expect(await db.pppoeUser.count({ where: { name: 'Imported' } })).toBe(1);
    expect(await db.pppoeUser.findUnique({ where: { id: id(20) } })).toMatchObject({ name: 'Imported', password: 'fixture' });
    expect(await db.radcheck.count({ where: { username: id(20), nas_identifier: id(1), value: 'fixture' } })).toBe(1);
  } finally {
    await db.radcheck.deleteMany({ where: { username: { startsWith: tag } } });
    await restoreGlobal();
  }
});

test('payment promises reject a foreign branch and serialize two concurrent submissions without leaking GPS', async () => {
  const username = id(21);
  const input = { promiseDate: new Date(Date.now() + 86400000).toISOString(), notes: 'visit', latitude: 15, longitude: 48 };
  const create = (n: number) => promise(mutate(input, 'POST'), reqId(n));
  const read = () => history(request('/promise'), reqId(21));
  const cancel = () => cancelPromise(mutate({}, 'DELETE'), reqId(21));
  try {
    await asCollector(2);
    expect((await read()).status).toBe(404);
    expect((await create(21)).status).toBe(404);
    await asCollector(1);
    // id(201) belongs to subscriber 51. Neither a foreign nor a paid bill is eligible.
    for (const [n, invoice] of [[21, 201], [51, 203]]) {
      expect((await promise(mutate({ ...input, invoiceId: id(invoice) }, 'POST'), reqId(n))).status).toBe(400);
    }
    const results = await Promise.all([create(21), create(21)]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await db.paymentPromise.count({ where: { pppoeUserId: username, status: 'active' } })).toBe(1);
    const scoped = await (await read()).json();
    expect(scoped.promises).toHaveLength(1);
    expect(scoped.promises[0].notes).toBe('visit');
    for (const field of ['latitude', 'longitude', 'password']) expect(scoped.promises[0]).not.toHaveProperty(field);
    await restoreGlobal();
    expect((await (await read()).json()).promises[0]).toMatchObject({ latitude: 15, longitude: 48 });
    await asCollector(2);
    expect((await cancel()).status).toBe(404);
    expect(await db.paymentPromise.count({ where: { pppoeUserId: username, status: 'active' } })).toBe(1);
    await asCollector(1);
    await db.radusergroup.create({ data: { username, groupname: 'keep', nas_identifier: id(2), priority: 1 } });
    expect((await cancel()).status).toBe(200);
    expect(await db.radusergroup.count({ where: { username, groupname: 'keep', nas_identifier: id(2) } })).toBe(1);
    expect(await db.radusergroup.count({ where: { username, groupname: 'isolir', nas_identifier: id(1) } })).toBe(1);
    expect(await db.paymentPromise.count({ where: { pppoeUserId: username, status: 'active' } })).toBe(0);
    expect(await db.pppoeUser.findUnique({ where: { id: username } })).toMatchObject({ status: 'isolated' });
  } finally {
    await restoreGlobal();
    await db.paymentPromise.deleteMany({ where: { pppoeUserId: username } });
    await db.radcheck.deleteMany({ where: { username } });
    await db.radreply.deleteMany({ where: { username } });
    await db.radusergroup.deleteMany({ where: { username } });
  }
});

test('the same attachment URL follows live ownership, account state, branch changes and revocation', async () => {
  const fs = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await fs.mkdtemp(join(tmpdir(), 'subscriber-files-'));
  vi.stubEnv('NEXTAUTH_SECRET', 'isolated-tests-only-ownership-key');
  vi.doMock('@/lib/upload-dir', () => ({ UPLOAD_DIR: root }));
  const card = 'pppoe-customers/id-cards', photo = 'pppoe-customers/installations';
  const { claimedFilename } = await import('@/server/services/upload-claim');
  const attachment = (dir: string) => '/uploads/' + dir + '/' + claimedFilename('admin:' + admin, dir, 'jpg');
  const identity = attachment(card), picture = attachment(photo), proof = '/uploads/topup-proofs/test-' + tag + '.jpg';
  const path = (value: string) => value.slice('/uploads/'.length).split('/');
  try {
    const { GET } = await import('@/app/api/uploads/[...path]/route');
    const get = (value: string) => GET(new NextRequest('http://localhost' + value),
      { params: Promise.resolve({ path: path(value) }) });
    for (const value of [identity, picture, proof]) {
      const parts = path(value);
      await fs.mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
      await fs.writeFile(join(root, ...parts), 'isolated-fixture');
      expect((await get(value)).status).toBe(404);
    }
    const save = (newCard: string) => editOne(mutate({ idCardPhoto: newCard, installationPhotos:[picture] }), reqId(8));
    const wrong = '/uploads/' + card + '/' + claimedFilename('admin:someone-else', card, 'jpg');
    expect((await save(wrong)).status).toBe(400);
    expect((await save(identity)).status).toBe(200);
    await db.topupRequest.create({ data: { id:id(995), pppoeUserId:id(8), pppoeUsername:id(8), requestedBy:'fixture',
      amount:10000, paymentMethod:'TRANSFER', proofPath:proof } });
    for (const value of [identity, picture, proof]) {
      const res = await get(value);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toContain('no-store');
      expect(await res.text()).toBe('isolated-fixture');
    }
    await asCollector(1);
    expect((await get(identity)).status).toBe(200);
    expect((await get(proof)).status).toBe(404);
    counters.edit = false;
    expect((await get(identity)).status).toBe(404);
    counters.edit = true;
    await db.adminUser.update({where:{id:admin},data:{role:'FINANCE'}});
    expect((await get(proof)).status).toBe(200);
    await db.pppoeUser.update({where:{id:id(8)},data:{routerId:id(2)}});
    for (const value of [identity, picture, proof]) expect((await get(value)).status).toBe(404);
    await asCollector(2);
    expect((await get(picture)).status).toBe(200);
    await db.adminUser.update({where:{id:admin},data:{isActive:false}});
    expect((await get(identity)).status).toBe(404);
    await db.adminUser.update({where:{id:admin},data:{isActive:true}});
    await db.pppoeUser.update({where:{id:id(9)},data:{idCardPhoto:identity}});
    expect((await get(identity)).status).toBe(404);
  } finally {
    await db.adminUser.update({ where:{id:admin}, data:{isActive:true} });
    await db.topupRequest.deleteMany({where:{id:id(995)}});
    await db.pppoeUser.updateMany({where:{id:{in:[id(8),id(9)]}},data:{idCardPhoto:null, installationPhotos:[], routerId:id(1)}});
    counters.edit = true;
    await restoreGlobal();
    await fs.rm(root, {recursive:true,force:true});
    vi.doUnmock('@/lib/upload-dir');
    vi.unstubAllEnvs();
  }
});

test('registration inbox, totals, documents and cleanup follow the current subscriber assignment', async () => {
  const { GET: inbox } = await import('@/app/api/admin/registrations/route');
  const { DELETE: remove } = await import('@/app/api/admin/registrations/[id]/route');
  const listing = async () => {
    const response = await inbox(request('?search=' + tag));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    return response.json();
  };
  try {
    await db.pppoeProfile.create({data:{id:id(993), name:id(993), price:10000, groupName:tag, downloadSpeed:1, uploadSpeed:1}});
    for (const user of [8,81]) {
      await db.registrationRequest.create({data:{id:id(900+user), name:tag, phone:id(900+user),
        address:'fixture', profileId:id(993), pppoeUserId:id(user), idCardPhoto:'hidden', status:'APPROVED'}});
    }
    await asCollector(1);
    const branch = await listing();
    expect(branch.stats.approved).toBe(1);
    expect(branch.registrations.map((r: {id:string})=>r.id)).toEqual([id(908)]);
    expect(branch.registrations[0]).not.toHaveProperty('idCardPhoto');
    expect((await remove(request(''),reqId(981))).status).toBe(404);
    expect((await remove(request(''),reqId(908))).status).toBe(409);
    await db.pppoeUser.update({where:{id:id(8)},data:{routerId:id(2)}});
    expect((await listing()).stats.approved).toBe(0);
    await restoreGlobal();
    const all = await listing();
    expect(all.stats.approved).toBe(2);
    expect(all.registrations[0].idCardPhoto).toBe('hidden');
  } finally {
    await db.registrationRequest.deleteMany({where:{profileId:id(993)}});
    await db.pppoeProfile.deleteMany({where:{id:id(993)}});
    await db.pppoeUser.update({where:{id:id(8)},data:{routerId:id(1)}});
    await restoreGlobal();
  }
});


test('a local transfer retains an independent, non-executable review of the original owner and router', async () => {
  const subscriber = id(918);
  const source = id(1), target = id(2);
  const cleanupIds: string[] = [];
  const { GET: failed } = await import('@/app/api/admin/external-tasks/failed/route');
  const { GET: stats } = await import('@/app/api/admin/external-tasks/stats/route');
  const { POST: retry } = await import('@/app/api/admin/external-tasks/retry/route');
  const { getDueTasks, claimTask } = await import('@/server/services/external-task.service');
  try {
    await restoreGlobal();
    await db.router.update({ where: { id: source }, data: { authMode: 'local' } });
    await db.pppoeUser.create({ data: {
      id: subscriber, username: subscriber, name: subscriber, phone: '', password: 'hidden-move',
      routerId: source, syncedToRadius: false,
    } });
    await asCollector(1);
    expect((await failed(request(''))).status).toBe(403);
    expect((await stats()).status).toBe(403);
    expect((await retry(mutate({ taskId: subscriber }, 'POST'))).status).toBe(403);
    expect((await edit(mutate({ id: subscriber, routerId: target }))).status).toBe(403);
    await restoreGlobal();
    expect((await edit(mutate({ id: subscriber, routerId: target }))).status).toBe(200);
    expect(await db.pppoeUser.findUniqueOrThrow({ where: { id: subscriber } })).toMatchObject({
      routerId: target, syncedToRadius: true,
    });
    expect(await db.radcheck.count({ where: { username: subscriber, nas_identifier: target } })).toBe(1);
    const response = await failed(request(''));
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const { data } = await response.json();
    const review = data.filter((row: {entityId: string; entityType: string}) =>
      row.entityId === subscriber && row.entityType === 'local_cleanup');
    expect(review).toHaveLength(1);
    const { id: taskId, updatedAt } = review[0];
    cleanupIds.push(taskId);
    expect(review[0]).toMatchObject({ routerId: source, operation: 'sync_mikrotik_delete',
      status: 'FAILED', canRetry: false });
    expect(JSON.stringify(data)).not.toMatch(/hidden-move|payload|password/);
    expect((await retry(mutate({ taskId, updatedAt }, 'POST'))).status).toBe(409);
    expect(await claimTask(db, taskId)).toBeNull();
    expect((await getDueTasks()).some(row => row.id === taskId)).toBe(false);
    expect(await db.externalTask.findUniqueOrThrow({ where: { id: taskId } })).toMatchObject({
      nextRetryAt: null, status: 'FAILED', maxRetries: 0, payload: { ownerId: subscriber, routerId: source },
    });
  } finally {
    await db.externalTask.deleteMany({ where: { OR: [{ id: { in: cleanupIds } }, { entityId: subscriber }] } });
    await db.radcheck.deleteMany({ where: { username: subscriber } });
    await db.radusergroup.deleteMany({ where: { username: subscriber } });
    await db.pppoeUser.deleteMany({ where: { id: subscriber } });
    await db.router.update({ where: { id: source }, data: { authMode: 'radius' } });
    await restoreGlobal();
  }
});

test.each(['PPPOE', 'HOTSPOT'] as const)('local %s moves keep local ownership and reject ambiguous destinations', async connectionType => {
  const subscriber = id(connectionType === 'PPPOE' ? 919 : 920);
  const source = id(1), target = id(2);
  const move = (fields = {}) => edit(mutate({ id: subscriber, routerId: target, ...fields }));
  const where = { entityType: 'pppoe_user', entityId: subscriber };
  const reviews = async () => (await db.externalTask.findMany({ where: { entityType: 'local_cleanup' } }))
    .filter(row => (row.payload as { ownerId?: string })?.ownerId === subscriber);
  try {
    await restoreGlobal();
    await db.router.updateMany({ where: { id: { in: [source, target] } }, data: { authMode: 'local' } });
    await db.pppoeUser.create({ data: {
      id: subscriber, username: subscriber, name: subscriber, phone: '', password: 'hidden-local-move',
      routerId: source, syncedToRadius: false, connectionType,
    } });
    await asCollector(1);
    expect((await move()).status).toBe(403);
    await restoreGlobal();
    expect((await move({ username: subscriber + '-renamed' })).status).toBe(400);
    expect((await move({ connectionType: connectionType === 'PPPOE' ? 'HOTSPOT' : 'PPPOE' })).status).toBe(400);
    await db.router.update({ where: { id: target }, data: { authMode: 'unknown' } });
    expect((await move()).status).toBe(400);
    await db.router.update({ where: { id: target }, data: { authMode: 'local', isActive: false } });
    expect((await move()).status).toBe(400);
    await db.router.update({ where: { id: target }, data: { ipAddress: '192.0.2.1', isActive: true } });
    expect((await move()).status).toBe(400);
    const router = await db.router.update({ where: { id: target }, data: { ipAddress: '192.0.2.2' } });
    const foreign = await db.radcheck.create({ data: {
      username: subscriber, nas_identifier: target, attribute: 'Auth-Type', op: ':=', value: 'Reject',
    } });
    expect((await move()).status).toBe(400);
    expect(await db.radcheck.findUnique({ where: { id: foreign.id } })).toEqual(foreign);
    await db.radcheck.delete({ where: { id: foreign.id } });
    expect(await db.pppoeUser.findUniqueOrThrow({ where: { id: subscriber } })).toMatchObject({
      routerId: source, username: subscriber, connectionType, syncedToRadius: false,
    });
    expect(await db.externalTask.count({ where })).toBe(0);
    expect(await reviews()).toHaveLength(0);

    const response = await move();
    expect(response.status).toBe(200);
    expect((await response.json()).user).toMatchObject({ routerId: target, syncedToRadius: false });
    expect(await db.radcheck.count({ where: { username: subscriber } })).toBe(0);
    expect(await db.radusergroup.count({ where: { username: subscriber } })).toBe(0);
    const jobs = await db.externalTask.findMany({ where });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      status: 'PENDING', operation: connectionType === 'PPPOE' ? 'sync_mikrotik_create' : 'sync_mikrotik_hotspot_update',
      payload: { routerId: target, routerRevision: router.updatedAt.toISOString(), username: subscriber },
    });
    const held = await reviews();
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({
      status: 'FAILED', nextRetryAt: null, maxRetries: 0, payload: { routerId: source, ownerId: subscriber },
    });
    expect(JSON.stringify([jobs, held])).not.toContain('hidden-local-move');
  } finally {
    const ids = (await reviews()).map(row => row.id);
    await db.externalTask.deleteMany({ where: { OR: [where, { id: { in: ids } }] } });
    await db.radcheck.deleteMany({ where: { username: subscriber } });
    await db.radusergroup.deleteMany({ where: { username: subscriber } });
    await db.pppoeUser.deleteMany({ where: { id: subscriber } });
    await db.router.update({ where: { id: target }, data: { authMode: 'radius', ipAddress: '192.0.2.2', isActive: true } });
    await db.router.update({ where: { id: source }, data: { authMode: 'radius' } });
    await restoreGlobal();
  }
});
