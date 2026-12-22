// Run the real route, service, address policy and worker. No credentials, DNS or device access.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { registerHooks } from 'node:module'

const good = { lan: [{ address: '10.5.0.1', family: 'IPv4' }] }
const policy = JSON.stringify({ west: { cidrs: ['10.5.0.0/24'] } })
const node = {
  id: 'radio', routerId: 'west', areaId: 'a', name: 'lab', address: '10.5.0.7', revision: 2,
  config: { site: 'lab', ping: true, https: true, snmp: 'v3' }, state: 'ONLINE',
}
const snapshot = (value) => () => value
const failure = () => { throw Error('SYNTHETIC_OS_DETAILS') }
let inspect, lookups, writes, transactions, scope, grants, api, rules, worker
export const networkInterfaces = () => { lookups++; return inspect() }
export const NextResponse = Response
export const requirePermission = async () => ({ authorized: true, userId: 'staff', session: {} })
export const antennaRateLimit = async () => false
export const resolveSessionOperatorScope = async () => scope
export const getUserPermissions = async () => grants.map((g) => 'antennas.' + g)
export const prisma = {
  $transaction: async (run) => { transactions++; return run(prisma) },
  $queryRaw: async () => [{ allowed: 1, policy: null }],
  antennaNode: {
    findFirst: async () => node,
    create: async () => { writes++ },
    updateMany: async () => { writes++; return { count: 1 } },
  },
  antennaEvent: { create: async () => { writes++ } },
}
const mocks = new Set(['next/server', '@/server/db/client', '@/server/middleware/api-auth',
  '@/server/middleware/rate-limit', '@/server/auth/resolve-operator-scope', '@/server/auth/permissions'])
const hooks = registerHooks({ resolve(name, ctx, next) {
  if (mocks.has(name) || (name === 'node:os' && ctx.parentURL?.endsWith('/antennas/policy.ts')))
    return { shortCircuit: true, url: import.meta.url }
  if (name.startsWith('@/server/antennas/'))
    return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href }
  return next(name, ctx)
} })
const defaults = {
  ANTENNAS_ENABLED: 'lab', ANTENNA_MANAGEMENT_NETWORKS: policy,
  SECRETS_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
}
const original = { ...process.env }
before(async () => {
  Object.assign(process.env, defaults)
  rules = await import('../src/server/antennas/policy.ts')
  worker = await import('../src/server/antennas/worker.ts')
  api = await import('../src/app/api/antennas/route.ts')
})
after(() => {
  hooks.deregister()
  for (const key in defaults) {
    if (original[key] == null) delete process.env[key]
    else process.env[key] = original[key]
  }
})
beforeEach(() => {
  scope = { userId: 'staff', isGlobal: false, isDenied: false, allowedRouterIds: ['west'], allowedAreaId: 'a' }
  grants = ['view', 'create', 'manage_credentials', 'monitor', 'update', 'backup', 'reboot']
  inspect = failure
  lookups = writes = transactions = 0
})

const authorize = (address = node.address, options = {}) =>
  rules.authorizeAddress('west', address, { ...rules.config.parse(node.config), ...options }, policy)
const forbidden = (e) => e instanceof rules.Denied && e.status === 403
const unavailable = (e) => !(e instanceof rules.Denied) && e.status === 503 &&
  /واجهات الشبكة/.test(e.message) && !e.stack.includes('SYNTHETIC_OS_DETAILS') && !e.cause

test('RP-02 policy rejects forbidden targets before inspecting any local interface', () => {
  for (const address of ['127.0.0.1', '10.6.0.2', '169.254.169.254', '::1']) assert.throws(() => authorize(address), forbidden)
  assert.throws(() => authorize(node.address, { port: 81 }), forbidden)
  assert.throws(() => authorize(node.address, { snmp: 'v2c' }), forbidden)
  assert.equal(lookups, 0)
})

test('RP-02 rejects unreadable, empty and incomplete snapshots, never reuses prior permission', () => {
  inspect = snapshot(good)
  authorize()
  for (const read of [failure, ...[{}, { eth: [] }, { eth: [{ family: 'IPv6', address: '::1' }] },
    { ...good, other: undefined }, { ...good, bad: [{ family: 'IPv4', address: 'wrong' }] }].map(snapshot)]) {
    inspect = read
    assert.throws(() => authorize(), unavailable)
  }
  inspect = snapshot({ ...good, vpn: [{ family: 'IPv4', address: node.address }] })
  assert.throws(() => authorize(), forbidden)
  inspect = snapshot(good)
  authorize()
})

const registration = {
  name: node.name, routerId: node.routerId, areaId: node.areaId, host: node.address, config: node.config,
  fingerprint: 'SHA256:' + 'A'.repeat(43),
  credentials: { username: 'lab', password: 'fixture', snmpUser: 'lab', auth: 'fixture1', privacy: 'fixture2' },
}
function post(action, data) {
  const body = JSON.stringify({ action, data })
  return api.POST(new Request('http://localhost/api/antennas', {
    method: 'POST', body, headers: {
      'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)),
    },
  }))
}
test('RP-02 cross-site discovery, stale identity and revoked permission remain 403 without writes', async () => {
  for (const other of [{ routerId: 'east' }, { areaId: 'b' }])
    assert.equal((await post('discover', { ...registration, ...other })).status, 403)
  scope.userId = 'revoked'
  assert.equal((await post('discover', registration)).status, 403)
  scope.userId = 'staff'
  grants = ['view']
  assert.equal((await post('discover', registration)).status, 403)
  assert.deepEqual([lookups, transactions, writes], [0, 0, 0])
})
test('RP-02 discovery, edits and native handoff return a safe non-cacheable 503 with no write or URL', async () => {
  const pair = { id: node.id, revision: node.revision }
  for (const [action, data] of [
    ['discover', registration],
    ['edit', { ...pair, name: node.name, config: node.config }],
    ['native', { ...pair, operation: 'reboot', recoveryConfirmed: true, snapshot: 'copy', mac: 'test' }],
  ]) {
    const response = await post(action, data)
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const result = await response.json()
    assert.deepEqual(Object.keys(result), ['error'])
    assert.match(result.error, /واجهات الشبكة/)
    assert.doesNotMatch(result.error, /SYNTHETIC|10\.5|fixture/)
  }
  assert.equal(lookups, 3)
  assert.equal(writes, 0)
})

test('RP-02 discovery verifies again inside the transaction and recovers on a new request', async () => {
  inspect = () => lookups === 1 ? good : failure()
  assert.equal((await post('discover', registration)).status, 503)
  assert.deepEqual([lookups, transactions, writes], [2, 1, 0])
  inspect = snapshot(good)
  const response = await post('discover', registration)
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(Object.keys(body).sort(), ['id', 'success'])
  assert.equal(body.success, true)
  assert.deepEqual([lookups, transactions, writes], [4, 2, 2]) // one node and its audit event
})

test('RP-02 no device call, credential read, sample, state or alert on local inspection failure', async (t) => {
  const unexpected = t.mock.fn()
  const transport = { ssh: unexpected, snmp: unexpected, ping: unexpected, httpsStatus: unexpected }
  await assert.rejects(worker.sample(prisma, node, transport, unexpected), unavailable)
  assert.deepEqual([unexpected.mock.callCount(), transactions, writes], [0, 0, 0])
})
test('RP-02 retry releases only the current lease, preserves a pending backup and logs one redacted cause', async (t) => {
  const log = t.mock.method(console, 'warn', () => {})
  const updates = []
  const db = { ...prisma, antennaNode: {
    findMany: async () => [{ id: node.id, revision: node.revision }],
    findFirstOrThrow: async () => ({ ...node, request: 'backup', requestedBy: 'staff' }),
    updateMany: async (u) => { updates.push(u); return { count: 1 } },
  } }
  const start = Date.now()
  assert.equal(await worker.tick(db, 1, {}), 0)
  assert.equal(updates.length, 2)
  const [claim, retry] = updates
  assert.ok(claim.data.lease)
  assert.equal(retry.where.lease, claim.data.lease)
  assert.equal(retry.where.revision, node.revision)
  assert.ok(retry.where.leaseUntil.gt instanceof Date)
  assert.deepEqual(retry.data, { nextCheck: retry.data.nextCheck, lease: null, leaseUntil: null })
  assert.ok(+retry.data.nextCheck >= start + 60000 && +retry.data.nextCheck <= Date.now() + 60000)
  assert.equal(transactions, 0)
  assert.deepEqual(log.mock.calls.map((x) => x.arguments), [['[antennas] local interface inspection unavailable; collection deferred']])
})
