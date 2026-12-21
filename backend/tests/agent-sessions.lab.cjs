// Run under the agent-vouchers workflow with a disposable migrated MariaDB.
// All requests use the real API and signed identities. No router is contacted.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { prisma: db } = require('@/server/db/client');
const { signAgentToken } = require('@/server/auth/agent-jwt');
const { GET, POST } = require('@/app/api/agent/sessions/route');

test('Distributor live sessions | ownership, totals and cursor continuity', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase_agent_sessions');
  assert.equal(url.search, '');
  // Exercise the in-process fallback without contacting a configured cache.
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  t.after(() => require('@/server/middleware/rate-limit').disconnectRateLimitStore());
  process.env.AGENT_JWT_SECRET = crypto.randomUUID();
  const key = crypto.randomUUID().slice(0, 8);
  const agentId = key + 'a', other = key + 'b', routerId = key + 'r', profileId = key + 'p';
  const ip = '192.0.2.51', alias = '192.0.2.52', foreign = '192.0.2.53';
  const start = new Date('2026-12-20T10:00:00Z');
  const extra = key + 'x';
  const card = n => key + 'V' + n;
  const row = (i, overrides = {}) => ({
    acctsessionid: 'real-' + i, acctuniqueid: key + i, username: card(i),
    nasipaddress: i === 1 ? alias : ip, acctstarttime: start, acctsessiontime: 3661,
    acctinputoctets: 4294967305n, acctoutputoctets: 0n, calledstationid: '',
    callingstationid: '02:11:22:33:44:' + i, framedipaddress: '198.51.100.' + i,
    acctterminatecause: '', ...overrides,
  });
  const token = await signAgentToken(agentId, agentId);
  const second = await signAgentToken(other, other);
  const endpoint = 'https://example.test/api/agent/sessions';
  const request = (auth, init) => new Request(endpoint, {
    headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' }, ...init,
  });
  const view = async (data = {}, status = 200, auth = token) => {
    const response = await POST(request(auth, { method: 'POST', body: JSON.stringify(data) }));
    assert.equal(response.status, status);
    assert.match(response.headers.get('cache-control'), /no-store/);
    return response.json();
  };
  t.after(async () => {
    await db.agentNotification.deleteMany({ where: { agentId: { in: [agentId, other] } } });
    await db.radacct.deleteMany({ where: { acctuniqueid: { startsWith: key } } });
    await db.pppoeUser.deleteMany({ where: { id: extra } });
    await db.hotspotVoucher.deleteMany({ where: { profileId } });
    await db.hotspotProfile.deleteMany({ where: { id: profileId } });
    await db.agent.deleteMany({ where: { id: { in: [agentId, other] } } });
    await db.router.deleteMany({ where: { id: { in: [routerId, extra] } } });
    await db.$disconnect();
  });
  const router = (id, nasname, ipAddress) => ({
    id, nasname, ipAddress, name: id, shortname: id, secret: crypto.randomUUID(),
  });
  await db.router.create({ data: router(routerId, alias, ip) });
  await db.agent.createMany({ data: [agentId, other].map(id => ({ id, name: id, phone: id, routerId })) });
  await db.hotspotProfile.create({ data: {
    id: profileId, name: key, sellingPrice: 100, resellerFee: 10, costPrice: 90,
    speed: '1M/1M', validityUnit: 'DAYS', validityValue: 1,
  } });
  await db.hotspotVoucher.createMany({ data: Array.from({ length: 15 }, (_, n) => ({
    id: card(n), code: card(n), agentId: n === 5 ? other : agentId,
    routerId, profileId, status: 'ACTIVE', createdAt: start, firstLoginAt: start,
  })) });
  await db.pppoeUser.create({ data: {
    id: extra, name: extra, username: card(6), phone: extra, password: crypto.randomUUID(), routerId,
  } });
  await db.radacct.createMany({ data: [
    row(0), row(1), row(2), row(3, { acctstarttime: null }), row(4, { acctstarttime: null }),
    row(5), row(6), row(7, { nasipaddress: foreign }), row(8, { acctstoptime: start }),
    row(9, { acctsessionid: 'hs-sync-9' }), row(10, { acctsessionid: 'mt-sync-10' }),
    row(11, { username: card(11).toLowerCase() }),
  ] });
  await t.test('no scope parameters, excess input, unauthenticated or malformed cursor', async () => {
    assert.equal((await POST(new Request(endpoint, { method: 'POST' }))).status, 401);
    for (const bad of [{ limit: 0 }, { limit: 101 }, { limit: 2.5 }, { search: 'a'.repeat(65) },
      { agentId: other }, { routerId }, { after: '-1' }, { after: '9223372036854775808' }]) {
      await view(bad, 400);
    }
    await view({ search: 'a'.repeat(1040) }, 413);
    const invalid = new Request(endpoint + '?limit=2x', { headers: request(token).headers });
    assert.equal((await GET(invalid)).status, 400);
  });
  await t.test('legacy GET, unsigned duration, correct totals and literal search beyond page one', async () => {
    const res = await GET(request(token));
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    const old = await res.json();
    assert.equal(old.sessions.length, 5);
    assert.equal(old.sessions[0].durationFormatted, '1h 1m 1s');
    assert.equal(old.sessions[0].acctInputOctets, 4294967305);
    const first = await view({ limit: 2 });
    assert.deepEqual(first.stats, { total: 5, upload: '21474836525', download: '0' });
    assert.equal(first.hasMore, true);
    assert.equal(first.partial, false);
    assert.ok(first.sessions.every(s => !('acctSessionId' in s) && !('nasIpAddress' in s)));
    for (const search of [card(0), '198.51.100.0', '02:11:22:33:44:0']) {
      const filtered = await view({ limit: 1, search });
      assert.equal(filtered.stats.total, 1);
      assert.equal(filtered.sessions[0].username, card(0));
    }
    assert.equal((await view({ search: '%' })).stats.total, 0);
    const separate = await view({}, 200, second);
    assert.deepEqual(separate.sessions.map(s => s.username), [card(5)]);
    await view({ after: separate.sessions[0].id }, 409);
    await view({ after: first.nextCursor, search: card(0) }, 409);
  });
  await t.test('ties, NULL timestamps, a new arrival, a retired anchor and missing counters', async () => {
    const a = await view({ limit: 2 });
    await db.radacct.create({ data: row(12, { acctinputoctets: null, acctoutputoctets: 9007199254740993n }) });
    const b = await view({ limit: 2, after: a.nextCursor });
    const c = await view({ limit: 2, after: b.nextCursor });
    assert.deepEqual([...a.sessions, ...b.sessions, ...c.sessions].map(s => s.username), [2, 1, 0, 4, 3].map(card));
    assert.deepEqual(c.stats, { total: 6, upload: null, download: '9007199254740993' });
    assert.equal(c.nextCursor, null);
    await db.radacct.update({ where: { radacctid: BigInt(a.nextCursor) }, data: { acctstoptime: start } });
    await view({ after: a.nextCursor }, 409);
  });
  await t.test('notification count, pages, updates and deletion stay inside one agent', async () => {
    const events = require('@/app/api/agent/notifications/route');
    const route = 'https://example.test/api/agent/notifications';
    const invoke = async (method, suffix, status, body) => {
      const res = await events[method](new Request(route + suffix, {
        method, headers: request(token).headers, body: JSON.stringify(body),
      }));
      assert.equal(res.status, status);
      return res.json();
    };
    const item = n => ({ id: key + '-' + n, agentId, type: 'fixture', title: 'test', message: 'test', createdAt: start });
    await db.agentNotification.createMany({ data: [item(1), item(2), { ...item(3), agentId: other }] });
    const first = await invoke('GET', '?limit=1', 200);
    assert.equal(first.unreadCount, 2);
    assert.equal(first.nextCursor, item(2).id);
    await db.agentNotification.create({ data: item(4) });
    const second = await invoke('GET', '?after=' + first.nextCursor, 200);
    assert.deepEqual(second.notifications.map(n => n.id), [item(1).id]);
    await invoke('GET', '?after=' + item(3).id, 409);
    await invoke('PUT', '', 400, { markAll: true, notificationIds: [item(1).id] });
    await invoke('PUT', '', 200, { notificationIds: [item(1).id, item(3).id] });
    assert.equal((await invoke('GET', '?countOnly=true', 200)).unreadCount, 2);
    await invoke('DELETE', '?id=' + item(3).id, 404);
    await invoke('DELETE', '?id=' + item(2).id, 200);
    await invoke('PUT', '', 200, { markAll: true });
    assert.equal((await invoke('GET', '?countOnly=true', 200)).unreadCount, 0);
    assert.equal(await db.agentNotification.count({ where: { agentId: other, isRead: false } }), 1);
  });
  await t.test('ambiguous and disabled NAS assignments, revocation and session isolation', async () => {
    await db.router.create({ data: { ...router(extra, foreign, ip), isActive: false } });
    const page = await view();
    assert.equal(page.partial, true);
    assert.equal(page.stats.total, 0);
    await db.router.update({ where: { id: extra }, data: { nasname: alias } });
    await view({}, 403);
    await db.agent.update({ where: { id: agentId }, data: { sessionVersion: { increment: 1 } } });
    await view({}, 401);
  });
});
