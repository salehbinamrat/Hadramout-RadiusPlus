// From backend/, in an EMPTY, disposable, migrated phase_agent_sessions database:
// V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx tests/agent-sessions.bench.cjs
// The fixture is retained for inspection. Dispose of the whole lab after use.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { prisma: db } = require('@/server/db/client');
const { signAgentToken } = require('@/server/auth/agent-jwt');
const { GET, POST } = require('@/app/api/agent/sessions/route');

const agentId = 'A', routerId = 'R', profileId = 'P', ip = '192.0.2.19';
const start = new Date('2026-12-19T00:00:00Z');
const code = i => 'test' + String(i).padStart(6, '0');

async function seed() {
  for (const model of [db.agent, db.router, db.hotspotProfile, db.hotspotVoucher, db.pppoeUser, db.radacct]) {
    assert.equal(await model.count(), 0, 'The benchmark requires a fresh database');
  }
  await db.router.create({ data: { id: routerId, name: 'مختبر', shortname: 'lab', nasname: ip,
    ipAddress: ip, secret: crypto.randomUUID() } });
  await db.agent.create({ data: { id: agentId, name: agentId, phone: agentId, routerId } });
  await db.hotspotProfile.create({ data: { id: profileId, name: 'مختبر', sellingPrice: 100, resellerFee: 10,
    costPrice: 90, speed: '1M/1M', validityUnit: 'DAYS', validityValue: 1 } });
  for (let n = 0; n < 2400; n += 400) {
    await db.hotspotVoucher.createMany({ data: Array.from({ length: 400 }, (_, j) => ({
      id: 'card'+(n+j), code: code(n+j), agentId, profileId, routerId,
      status: 'ACTIVE', createdAt: start, firstLoginAt: start,
    })) });
  }
  for (let n = 0; n < 24000; n += 500) {
    await db.radacct.createMany({ data: Array.from({ length: 500 }, (_, j) => {
      const i = n+j;
      const acctstarttime = new Date(start.getTime()+Math.floor(i/8)*1000);
      return {
        acctuniqueid: 'aid'+i, acctsessionid: 'real'+i, username: code(i%2400), nasipaddress: ip, acctstarttime,
        acctstoptime: i < 2400 ? null : acctstarttime, acctinputoctets: 100000+i, acctoutputoctets: 200000+i,
        acctsessiontime: 100, calledstationid: '', callingstationid: '02:00:00:00:00:33', acctterminatecause: '',
        framedipaddress: '198.51.100.18',
      };
    }) });
  }
}

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase_agent_sessions');
  assert.equal(url.search, '');
  process.env.AGENT_JWT_SECRET = crypto.randomUUID();
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  await seed();
  const token = await signAgentToken(agentId, agentId);
  async function sample(method) {
    const legacy = method === 'GET';
    const req = new Request('https://example.test/api/agent/sessions', {
      method, headers: { Authorization: 'Bearer '+token, 'Content-Type': 'application/json' },
      body: legacy ? undefined : JSON.stringify({ limit: 50 }),
    });
    const t = performance.now();
    const response = await (legacy ? GET(req) : POST(req));
    const text = await response.text();
    const ms = performance.now() - t;
    assert.equal(response.status, 200);
    const data = JSON.parse(text);
    assert.equal(data.hasMore, true);
    assert.equal(data.sessions.length, legacy ? 1000 : 50);
    if (!legacy) assert.deepEqual(data.stats, { total: 2400, upload: '242878800', download: '482878800' });
    return { ms, bytes: Buffer.byteLength(text), ids: data.sessions.slice(0, 50).map(s => s.id) };
  }
  const runs = { GET: [], POST: [] };
  for (let i = 0; i < 24; i++) {
    const pair = {};
    for (const method of (i%2 ? ['GET','POST'] : ['POST','GET'])) {
      pair[method] = await sample(method);
      if (i >= 4) runs[method].push(pair[method]);
    }
    assert.deepEqual(pair.GET.ids, pair.POST.ids);
  }
  for (const [method, rows] of Object.entries(runs)) {
    const ms = rows.map(r => r.ms).sort((a, b) => a-b);
    const percentile = p => Number(ms[Math.ceil(ms.length*p)-1].toFixed(2));
    console.log(JSON.stringify({ method, samples: ms.length, bytes: rows[0].bytes,
      p50: percentile(.5), p95: percentile(.95), max: percentile(1) }));
  }
}

main().catch(error => {
  console.error('Session lab failed:', error.name, error.code ?? '');
  process.exitCode = 1;
}).finally(async () => {
  require('@/server/middleware/rate-limit').disconnectRateLimitStore();
  await db.$disconnect();
});
