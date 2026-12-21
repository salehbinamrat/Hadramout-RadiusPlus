// Exercise the real supervisor on an empty, disposable local database only.
// Stop it BEFORE enrolling fixtures. No I/O to a device or a network.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const url = new URL(process.env.DATABASE_URL)
if (
  url.search ||
  url.hash ||
  url.protocol !== 'mysql:' ||
  process.env.V24_DISPOSABLE_DB !== 'yes' ||
  url.host !== '127.0.0.1:3306' ||
  url.pathname !== '/phase_antenna_access' ||
  process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
)
  throw Error('Disposable database required')
for (const key of Object.keys(process.env)) if (key.startsWith('ANTENNA')) delete process.env[key]
process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString('base64')
const { PrismaClient } = require('@prisma/client')
const { execute, readPanel } = require('../src/server/antennas/service.ts')
const { superviseAntennas } = require('../src/server/antennas/supervisor.ts')
const { tick } = require('../src/server/antennas/worker.ts')
const { identify, status } = require('../src/server/antennas/telemetry.ts')
const { grants } = require('../src/server/antennas/policy.ts')
const { managementKey } = require('../src/server/antennas/management.ts')
const db = new PrismaClient()

test('scheduler starts an isolated collector without environment flags and stops it cleanly', async () => {
  assert.equal(await db.antennaNode.count(), 0)
  const key = 'antennas.heartbeat'
  await db.appFlag.deleteMany({ where: { key } })
  let child
  const stop = superviseAntennas(
    process.cwd(),
    (...args) => (child = require('node:child_process').fork(...args)),
  )
  try {
    for (let i = 0; i < 75; i++) {
      if (await db.appFlag.findUnique({ where: { key } })) break
      await delay(200)
    }
    const beat = await db.appFlag.findUniqueOrThrow({ where: { key } })
    assert.ok(Date.now() - Date.parse(beat.value) < 15000)
  } finally {
    await stop()
    await db.$disconnect()
  }
  assert.equal(child.exitCode, 0)
  assert.equal(child.connected, false)
})

test('installed scheduler starts the worker on an empty database without an external service', async () => {
  assert.equal(await db.antennaNode.count(), 0)
  const key = 'antennas.heartbeat'
  await db.appFlag.deleteMany({ where: { key } })
  const server = require('node:http').createServer((req, res) => {
    req.resume()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"success":true}')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const cron = require('node:child_process').fork(require('node:path').resolve('cron-runner.ts'), [], {
    execArgv: ['--import', 'tsx'],
    env: {
      ...process.env,
      CRON_SECRET: randomBytes(32).toString('hex'),
      NODE_ENV: 'production',
      CRON_API_URL: 'http://127.0.0.1:' + server.address().port,
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  try {
    for (let i = 0; i < 75 && cron.exitCode === null; i++) {
      if (await db.appFlag.findUnique({ where: { key } })) break
      await delay(200)
    }
    const beat = await db.appFlag.findUniqueOrThrow({ where: { key } })
    assert.ok(Date.now() - Date.parse(beat.value) < 15000)
  } finally {
    if (cron.exitCode === null && !cron.signalCode) {
      const end = require('node:events').once(cron, 'exit')
      cron.kill('SIGTERM')
      const timer = setTimeout(() => cron.kill('SIGKILL'), 8000)
      await end
      clearTimeout(timer)
    }
    server.close()
    await db.$disconnect()
  }
  assert.equal(cron.exitCode, 0)
})

test('live scope, enrollment, encrypted snapshot, native preflight, revocation and recovery', async () => {
  const routerId = randomUUID(),
    areaId = randomUUID(),
    userId = randomUUID()
  const owner = {
    scope: { role: 'SUPER_ADMIN', username: 'lab', userId, isGlobal: true, isDenied: false },
    grants,
  }
  const scoped = {
    scope: {
      ...owner.scope,
      role: 'ADMIN',
      isGlobal: false,
      allowedRouterIds: [routerId],
      allowedAreaId: areaId,
    },
    grants,
  }
  const send = (action, data, a = owner) => execute(db, a, action, data)
  const panel = (actor = owner) => readPanel(db, actor, new URLSearchParams())
  const host = '10.202.18.6',
    mac = 'EA:00:00:00:01:06',
    password = randomBytes(18).toString('hex')
  const form = {
    routerId,
    areaId,
    host,
    name: 'اختبار',
    fingerprint: 'SHA256:' + 'a'.repeat(43),
    config: { site: 'مختبر', link: 'PtP', https: true, backup: 'daily' },
    credentials: { username: 'lab', password },
  }
  const policy = { cidrs: [host + '/32'], ssh: [22], https: [443], snmp: [], isolatedV2: false }
  const change = { routerId, revision: null, policy }
  let calls = 0
  const fixture = {
    async ssh() {
      calls++
      return {
        identity: identify('board.name=PowerBeam 5AC\nboard.hwaddr=' + mac, 'WA.v8.7.22.123'),
        radioAt: Date.now(),
        radio: status('signal=-68,noise=-94,mode=ap,uptime=300'),
        clients: [],
        snapshot: 'ssid=test\npassword=' + password,
        lan: null,
        wireless: null,
        capabilities: { signal: true, stations: true },
      }
    },
    async httpsStatus() {
      throw Error('HTTPS_LOGIN')
    },
  }
  try {
    await db.router.create({
      data: {
        id: routerId,
        ipAddress: '10.202.18.1',
        nasname: '10.202.18.2',
        name: routerId,
        shortname: routerId,
        secret: password,
      },
    })
    await db.pppoeArea.create({ data: { id: areaId, name: areaId } })
    assert.equal((await panel()).fast, true)
    assert.equal((await panel(scoped)).management, undefined)
    await assert.rejects(send('discover', form), { status: 403 })
    await assert.rejects(send('management', change, scoped), { status: 403 })
    await assert.rejects(send('management', change, { ...owner, grants: ['view', 'configure'] }), {
      status: 403,
    })
    for (const bad of ['8.8.8.8/32', '127.0.0.1/32', '10.0.0.0/8', '10.1.1.4/24', '10.0.0.0/33']) {
      await assert.rejects(send('management', { ...change, policy: { ...policy, cidrs: [bad] } }), {
        status: 400,
      })
    }
    await send('management', change)
    const saved = (await panel()).management.policies[0]
    assert.deepEqual(saved.policy, policy)
    await assert.rejects(send('management', change), { status: 409 })
    await assert.rejects(send('discover', { ...form, host: '10.202.18.7' }), { status: 403 })
    await assert.rejects(send('discover', { ...form, config: { ...form.config, port: 2222 } }), {
      status: 403,
    })
    process.env.ANTENNA_MANAGEMENT_NETWORKS = '{}'
    assert.equal((await panel()).management.external, true)
    await assert.rejects(send('management', saved), { status: 409 })
    await assert.rejects(send('discover', form), { status: 403 })
    delete process.env.ANTENNA_MANAGEMENT_NETWORKS
    const { id } = await send('discover', form, scoped)
    const node = () => db.antennaNode.findUniqueOrThrow({ where: { id } })
    assert.equal(await tick(db, 1, fixture), 1)
    assert.equal((await node()).state, 'ONLINE')
    assert.equal((await node()).latest.https, false)
    const snap = await db.antennaSnapshot.findFirstOrThrow({ where: { nodeId: id } })
    assert.ok(!snap.vault.includes(password))
    const view = { id, snapshot: snap.id }
    assert.equal((await send('compatible', view)).verified, true)
    const intent = { ...view, revision: 1, operation: 'configure', mac, recoveryConfirmed: true }
    await assert.rejects(send('native', { ...intent, mac: '00' }), { status: 409 })
    await assert.rejects(send('native', { ...intent, revision: 2 }), { status: 409 })
    await assert.rejects(send('native', { ...intent, recoveryConfirmed: false }))
    await assert.rejects(
      send('native', intent, { ...scoped, scope: { ...scoped.scope, allowedAreaId: 'other' } }),
      { status: 404 },
    )
    for (const operation of ['reboot', 'configure', 'firmware', 'restore']) {
      const request = { ...intent, operation }
      await assert.rejects(
        send('native', request, { ...scoped, grants: grants.filter((g) => g !== operation) }),
        { status: 403 },
      )
      assert.deepEqual(await send('native', request), { id, url: 'https://' + host + '/' })
    }
    const events = await db.antennaEvent.findMany({ where: { nodeId: id, code: 'NATIVE_PREPARE' } })
    assert.equal(events.length, 4)
    assert.ok(!JSON.stringify(events).includes(password))
    const { identity, latest } = await node()
    await db.antennaNode.update({ where: { id }, data: { latest: { ...latest, verifiedWebPort: 9443 } } })
    await assert.rejects(send('native', intent), { status: 409 })
    await db.antennaNode.update({ where: { id }, data: { latest } })
    await db.antennaSnapshot.update({ where: { id: snap.id }, data: { at: new Date(Date.now() - 901000) } })
    await assert.rejects(send('native', intent), { status: 409 })
    await db.antennaSnapshot.update({ where: { id: snap.id }, data: { at: snap.at } })
    await db.antennaNode.update({ where: { id }, data: { identity: { ...identity, build: 'new' } } })
    await assert.rejects(send('compatible', view))
    await assert.rejects(send('native', intent))
    assert.equal((await send('verify', view)).verified, true)
    await db.antennaNode.update({ where: { id }, data: { identity, nextCheck: new Date(0) } })
    await send('management', { ...saved, policy: null })
    await assert.rejects(send('native', intent), { status: 403 })
    assert.equal(await tick(db, 1, fixture), 1)
    assert.equal((await node()).state, 'BLOCKED')
    assert.equal(calls, 1)
    await send('management', change)
    await send('edit', { id, revision: 1, name: form.name, config: form.config })
    assert.equal(await tick(db, 1, fixture), 1)
    assert.equal((await node()).state, 'ONLINE')
    assert.equal(calls, 2)
    assert.equal(await db.activityLog.count({ where: { userId, module: 'antennas' } }), 3)
    const join = { routerId, subscribed: true }
    const subscriptions = () => readPanel(db, scoped, new URLSearchParams({ notifications: '1' }))
    await assert.rejects(send('subscribe', { ...join, admin: 'other' }, scoped))
    await assert.rejects(send('subscribe', { routerId: 'other', subscribed: true }, scoped), { status: 403 })
    await send('subscribe', join, scoped)
    await send('subscribe', join, scoped)
    assert.deepEqual((await subscriptions()).subscriptions.networks, [routerId])
    const { recipientList } = require('../src/server/antennas/subscriptions.ts')
    assert.deepEqual(await recipientList(db), [{ admin: userId, network: routerId }])
    process.env.ANTENNA_RECIPIENTS = '[]'
    assert.deepEqual(await recipientList(db), [])
    await assert.rejects(send('subscribe', join), { status: 409 })
    delete process.env.ANTENNA_RECIPIENTS
    await send('subscribe', { ...join, subscribed: false }, scoped)
    assert.deepEqual(await recipientList(db), [])
  } finally {
    delete process.env.ANTENNA_MANAGEMENT_NETWORKS
    for (const table of ['antennaSnapshot', 'antennaSample', 'antennaHour', 'antennaEvent'])
      await db[table].deleteMany({ where: { node: { routerId } } })
    await db.antennaNode.deleteMany({ where: { routerId } })
    delete process.env.ANTENNA_RECIPIENTS
    await db.appFlag.deleteMany({
      where: {
        OR: [
          { key: managementKey(routerId) },
          { key: { startsWith: 'antennas.push.' }, value: { contains: userId } },
        ],
      },
    })
    await db.activityLog.deleteMany({ where: { userId } })
    await db.pppoeArea.deleteMany({ where: { id: areaId } })
    await db.router.deleteMany({ where: { id: routerId } })
    await db.$disconnect()
  }
})
