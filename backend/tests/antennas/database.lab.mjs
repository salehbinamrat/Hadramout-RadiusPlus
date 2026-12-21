// Disposable fixtures only. No physical devices, real credentials or outbound network.
import { randomBytes, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { execute, readPanel } from '../../src/server/antennas/service.ts'
import { pollWindow } from '../../src/server/antennas/poll-window.ts'
import { tick } from '../../src/server/antennas/worker.ts'
import { status, identify } from '../../src/server/antennas/telemetry.ts'
import { dispatch } from '../../src/server/antennas/notify.ts'
import { grants } from '../../src/server/antennas/policy.ts'
import { PrismaClient } from '@prisma/client'
if (
  !['antenna_lab', 'hadramout_maintenance_lab'].includes(
    new URL(process.env.DATABASE_URL).pathname.slice(1),
  ) ||
  process.env.ANTENNA_DISPOSABLE !== 'yes' ||
  new URL(process.env.DATABASE_URL).hostname !== '127.0.0.1'
)
  throw Error('Disposable lab required')
const db = globalThis.antennaFixtureDb ?? new PrismaClient()
const routerId = randomUUID(),
  areaId = randomUUID(),
  password = randomBytes(16).toString('hex')
process.env.ANTENNAS_ENABLED = 'lab'
process.env.ANTENNA_MANAGEMENT_NETWORKS = JSON.stringify({ [routerId]: { cidrs: ['10.200.1.0/24'] } })
process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString('base64')
process.env.ANTENNA_RECIPIENTS = '[]'
const access = {
  scope: {
    isGlobal: false,
    isDenied: false,
    allowedAreaId: areaId,
    allowedRouterIds: [routerId],
    userId: 'lab',
  },
  grants,
}
const send = (action, data, a = access) => execute(db, a, action, data)
const form = {
  routerId,
  areaId,
  name: 'اختبار',
  host: '10.200.1.6',
  fingerprint: 'SHA256:' + 'a'.repeat(43),
  credentials: { username: 'test', password },
  config: { site: 'تجربة', link: 'PtP', ping: true },
}
const panel = (id, a = access) => readPanel(db, a, new URLSearchParams(id ? { id } : {}))
const mac = 'EA:00:00:00:01:01'
let signal = -82,
  calls = 0,
  fail = '',
  pings = true
const fixture = {
  async ping() {
    return { ok: pings, latency: 10 }
  },
  async ssh() {
    calls++
    if (fail) throw Error(fail)
    return {
      identity: identify('board.name=PowerBeam 5AC\nboard.hwaddr=' + mac, 'WA.v8.7.22.123'),
      radioAt: Date.now(),
      radio: status('signal=' + signal + ',noise=-94,mode=ap,uptime=300'),
      clients: [{ mac }],
      snapshot: 'ssid=test\npassword=' + password,
      lan: null,
      wireless: null,
      capabilities: { signal: true, stations: true },
    }
  },
}
try {
  await db.router.create({
    data: {
      id: routerId,
      ipAddress: '10.200.1.1',
      nasname: '10.200.1.2',
      shortname: routerId,
      name: routerId,
      secret: password,
    },
  })
  await db.pppoeArea.create({ data: { id: areaId, name: areaId } })
  // Both the IP and the separate NAS name must be denied, even if only one matches.
  for (const host of ['10.200.1.1', '10.200.1.2']) {
    await assert.rejects(send('discover', { ...form, host }), { status: 403 })
  }
  await db.pppoeArea.update({ where: { id: areaId }, data: { isActive: false } })
  await assert.rejects(send('discover', form), { status: 403 })
  await db.pppoeArea.update({ where: { id: areaId }, data: { isActive: true } })
  await assert.rejects(send('discover', form, { ...access, grants: ['view', 'create'] }))
  const { id } = await send('discover', form)
  await assert.rejects(send('discover', form))
  const out = { ...access, scope: { ...access.scope, allowedAreaId: 'elsewhere' } }
  assert.equal((await panel(null, out)).total, 0)
  await assert.rejects(panel(id, out))
  await assert.rejects(send('archive', { id, revision: 1 }, out))
  await assert.rejects(send('reboot', { id, revision: 1 }))
  await assert.rejects(send('edit', { ...form, id, revision: 1 }, out))
  const find = () => db.antennaNode.findUniqueOrThrow({ where: { id } })
  const initial = await find()
  assert.ok(initial.vault.startsWith('enc:v1:') && !initial.vault.includes(password))
  await Promise.all([tick(db, 2, fixture), tick(db, 2, fixture)])
  assert.equal(calls, 1)
  // A duplicate observation is not a duplicate identity. Its entire write
  // must roll back, including any alert recovery in the same transaction.
  const first = await db.antennaSample.findFirstOrThrow({ where: { nodeId: id } })
  const force = () =>
    db.antennaNode.update({
      where: { id },
      data: { nextCheck: new Date(0), counters: { nextPoll: 0 } },
    })
  await force()
  const duplicate = {
    ...fixture,
    async ssh() {
      const data = await fixture.ssh()
      return {
        ...data,
        radio: { ...data.radio, signal: -60 },
        wireless: { at: +first.at, iface: 'ath0', rx: '1', tx: '1', uptime: 300 },
      }
    },
  }
  assert.equal(await tick(db, 1, duplicate, pollWindow(100)), 0)
  assert.equal((await find()).state, 'ONLINE')
  assert.equal((await find()).lease, null)
  assert.equal((await find()).latest.signal, -82)
  assert.equal(
    await db.antennaEvent.count({ where: { nodeId: id, code: 'WEAK', resolved: null, kind: 'ALERT' } }),
    1,
  )
  assert.equal(await db.antennaEvent.count({ where: { nodeId: id, kind: 'RECOVERY' } }), 0)
  // Another owner took over while the timed-out worker was still reading.
  const successor = randomUUID()
  await force()
  const late = {
    ...fixture,
    async ssh() {
      const data = await fixture.ssh()
      await db.antennaNode.update({
        where: { id },
        data: { lease: successor, leaseUntil: new Date(Date.now() + 60000) },
      })
      return data
    },
  }
  assert.equal(await tick(db, 1, late, pollWindow(100)), 0)
  assert.equal((await find()).lease, successor)
  assert.equal(await db.antennaSample.count({ where: { nodeId: id } }), 1)
  await db.antennaNode.update({ where: { id }, data: { lease: null, leaseUntil: null } })
  const step = async () => {
    await db.antennaNode.update({
      where: { id },
      data: { nextCheck: new Date(0), counters: { ...(await find()).counters, nextPoll: 0 } },
    })
    await tick(db, 1, fixture)
  }
  await step()
  let data = await panel(id)
  assert.equal(data.device.state, 'ONLINE')
  assert.equal(data.device.latest.signal, -82)
  assert.ok(data.history.length > 0)
  assert.match(data.device.latest.fieldSeries, /^[0-9a-f]{32}$/)
  assert.ok(
    data.history.every((row) => row.fieldSeries === data.device.latest.fieldSeries && row.radioAt > 0),
  )
  const viewOnly = await panel(id, { ...access, grants: ['view'] })
  assert.equal(viewOnly.device.latest.fieldSeries, undefined)
  assert.ok(viewOnly.history.every((row) => row.fieldSeries === undefined))
  const summary = await panel()
  assert.equal(summary.overview[0].signal, -82)
  assert.equal(summary.overview[0].stations, undefined)
  assert.equal((await panel(null, out)).overview.length, 0)
  const fleetSummary = async (a = access) => readPanel(db, a, new URLSearchParams({ days: '7' }))
  const report = (await fleetSummary()).report
  assert.equal(report.series.length, 1)
  assert.equal(Number.isFinite(report.series[0].at), true)
  assert.equal(report.series[0].rx, null)
  assert.equal(report.series[0].valid, 2)
  assert.equal((await fleetSummary(out)).report.series.length, 0)
  pings = false
  for (let i = 0; i < 3; i++) {
    await db.antennaNode.update({ where: { id }, data: { nextCheck: new Date(0) } })
    await tick(db, 1, fixture)
  }
  assert.equal((await find()).state, 'ONLINE')
  pings = true
  assert.equal(data.alerts.filter((e) => e.code === 'WEAK').length, 1)
  assert.ok(!JSON.stringify(data).includes(password) && !JSON.stringify(data).includes('enc:v1'))
  assert.equal((await panel(id, { ...access, grants: ['view'] })).device.latest.stations, undefined)
  await send('ack', { id, event: data.alerts.find((e) => e.code === 'WEAK').id })
  signal = -70
  await step()
  data = await panel(id)
  assert.equal(data.alerts.filter((e) => e.code === 'WEAK' && e.kind === 'RECOVERY').length, 1)
  assert.equal(data.alerts.filter((e) => e.code === 'WEAK' && e.ackBy === 'lab').length, 1)
  await db.antennaNode.update({ where: { id }, data: { lastSeen: new Date(0) } })
  await send('backup', { id, revision: 1 })
  await tick(db, 1, fixture)
  const snapshot = (await panel(id)).snapshots[0]
  assert.ok(snapshot)
  assert.equal((await send('verify', { id, snapshot: snapshot.id })).verified, true)
  await assert.rejects(send('verify', { id, snapshot: snapshot.id }, out))
  await assert.rejects(
    send('download', { id, snapshot: snapshot.id }, { ...access, grants: ['view', 'backup'] }),
  )
  const { archive } = await send('download', { id, snapshot: snapshot.id })
  assert.ok(archive.vault.startsWith('enc:v1:'))
  assert.equal(archive.nodeId, id)
  assert.equal(JSON.stringify(archive).includes(password), false)
  await assert.rejects(send('restore', { id, revision: 2 }))
  fail = 'SSH'
  await step()
  assert.equal((await find()).state, 'DEGRADED')
  pings = false
  await step()
  await step()
  await step()
  assert.equal((await find()).state, 'UNREACHABLE')
  fail = ''
  await step()
  assert.equal((await find()).state, 'UNREACHABLE')
  await step()
  assert.equal((await find()).state, 'ONLINE')
  fail = 'AUTH'
  await step()
  assert.equal((await find()).state, 'BLOCKED')
  const before = calls
  await step()
  assert.equal(calls, before)
  await assert.rejects(send('probe', { id, revision: 2 }))
  await send('edit', { id, revision: 2, name: 'جهاز', config: form.config, credentials: form.credentials })
  await assert.rejects(send('archive', { id, revision: 2 }))
  await send('schedule', {
    id,
    revision: 3,
    from: new Date().toISOString(),
    to: new Date(Date.now() + 60000).toISOString(),
  })
  await send('cancel', { id, revision: 4 })
  await dispatch(
    db,
    async () => false,
    async () => {
      throw Error('External call forbidden')
    },
  )
  await send('archive', { id, revision: 5 })
  assert.equal((await find()).vault, '')
  assert.equal((await panel()).total, 0)
  // Regressions from the pre-merge review. All I/O stays inside the fixture.
  const { events } = await import('../../src/server/antennas/worker.ts')
  const { addHour } = await import('../../src/server/antennas/analysis.ts')
  const { id: replacement } = await send('discover', { ...form, replaceArchived: true })
  const current = () => db.antennaNode.findUniqueOrThrow({ where: { id: replacement } })
  const revise = async (action, extra = {}, granted = access) =>
    send(action, { id: replacement, revision: (await current()).revision, ...extra }, granted)
  const run = async (full = true) => {
    await db.antennaNode.update({
      where: { id: replacement },
      data: {
        nextCheck: new Date(0),
        ...(full ? { counters: { ...(await current()).counters, nextPoll: 0 } } : {}),
      },
    })
    await tick(db, 1, fixture)
  }
  fail = ''
  signal = -62
  await run()
  assert.notEqual(id, replacement)
  assert.equal((await find()).state, 'ARCHIVED')
  await assert.rejects(send('verify', { id: replacement, snapshot: snapshot.id }))
  const limited = { ...access, grants: ['view', 'update'] }
  const initialConfig = (await current()).config
  await revise('edit', { name: 'اسم جديد', config: initialConfig }, limited)
  for (const patch of [
    { alerts: false },
    { limits: { ...initialConfig.limits, weak: -85 } },
    { site: 'different' },
    { poll: 400 },
  ]) {
    await assert.rejects(revise('edit', { name: 'test', config: { ...initialConfig, ...patch } }, limited), {
      status: 403,
    })
  }
  fail = 'STATUS'
  pings = false
  await run()
  fail = ''
  const atError = calls
  for (let i = 0; i < 3; i++) await run(false)
  assert.equal(calls - atError, 1)
  assert.equal((await current()).state, 'ONLINE')
  assert.equal(
    await db.antennaEvent.count({ where: { nodeId: replacement, kind: 'ALERT', code: 'UNREACHABLE' } }),
    0,
  )
  pings = true
  await db.antennaNode.update({ where: { id: replacement }, data: { lastSeen: new Date(0) } })
  await revise('backup')
  await assert.rejects(
    revise('edit', { name: 'rotate', config: initialConfig, credentials: form.credentials }),
    { status: 409 },
  )
  await assert.rejects(revise('archive'), { status: 409 })
  await run()
  const archive2 = (await panel(replacement)).snapshots
  assert.equal(archive2.length, 1)
  const original = fixture.ssh
  let counterAt = Date.now() - 65000,
    rx = 1000000
  fixture.ssh = async () => ({
    ...(await original()),
    identity: identify('board.name=PowerBeam 5AC\nboard.hwaddr=' + mac, 'WA.v8.7.23.124'),
    wireless: { at: counterAt, iface: 'ath0', uptime: rx === 1000000 ? 300 : 360, rx: String(rx), tx: '100' },
  })
  await run()
  counterAt += 60000
  rx += 6000000
  await run()
  const sample = await db.antennaSample.findUniqueOrThrow({
    where: { nodeId_at: { nodeId: replacement, at: new Date(counterAt) } },
  })
  assert.equal(sample.metrics.counterStart, counterAt - 60000)
  assert.equal(sample.metrics.rxMbps, 0.8)
  assert.equal(sample.metrics.counterInterface, 'ath0')
  assert.ok(sample.metrics.collectedAt > counterAt)
  fixture.ssh = original
  assert.ok((await send('verify', { id: replacement, snapshot: archive2[0].id })).verified)
  assert.ok(
    (await send('download', { id: replacement, snapshot: archive2[0].id })).archive.vault.startsWith('enc:'),
  )
  const node = await current()
  const mock = {
    antennaEvent: db.antennaEvent,
    adminUser: {
      findUnique: async ({ where }) => ({
        id: where.id,
        role: 'SUPER_ADMIN',
        username: 'lab',
        isActive: true,
      }),
    },
  }
  process.env.ANTENNA_RECIPIENTS = JSON.stringify(
    ['one', 'two'].map((admin) => ({ admin, network: routerId })),
  )
  const sent = []
  const clock = Date.now() + 60000
  const deliver = async (t, failSecond = false) =>
    dispatch(
      mock,
      async () => true,
      async (user, m) => {
        if (m.body.includes('LAB_')) sent.push([user, m.title, m.body.split(' · ')[2]])
        return { sent: failSecond && user === 'two' ? 0 : 1 }
      },
      new Date(clock + t),
    )
  const trigger = (name, on, t) => events(db, node, { [name]: on }, new Date(clock + t), true)
  await trigger('LAB_SHORT', true, 0)
  await trigger('LAB_SHORT', false, 2000)
  await deliver(15000)
  assert.equal(sent.length, 0)
  await trigger('LAB_LONG', true, 20000)
  await Promise.all([deliver(31000, true), deliver(31000, true)])
  assert.deepEqual(sent.map((v) => v[0]).sort(), ['one', 'two'])
  await deliver(32000)
  assert.equal(sent.length, 2)
  await deliver(45000)
  assert.deepEqual(
    sent.slice(2).map((v) => v[0]),
    ['two'],
  )
  await trigger('LAB_LONG', false, 50000)
  await deliver(65000)
  assert.equal(sent.filter((v) => v[1].includes('تعافي')).length, 2)
  await db.antennaNode.update({
    where: { id: replacement },
    data: { maintenanceFrom: new Date(clock + 66000), maintenanceTo: new Date(clock + 90000) },
  })
  await events(db, node, { LAB_MUTE: true }, new Date(clock + 67000), false)
  await deliver(80000)
  assert.equal(sent.length, 5)
  await deliver(92000)
  assert.equal(sent.filter((v) => v[2] === 'LAB_MUTE').length, 2)
  const hour = 3600000,
    h = Math.floor(Date.now() / hour) * hour - 72 * hour
  const between = (start, end) =>
    readPanel(
      db,
      access,
      new URLSearchParams({
        id: replacement,
        from: new Date(h + start * 60000).toISOString(),
        to: new Date(h + end * 60000).toISOString(),
      }),
    )
  for (let i = 0; i < 2; i++) {
    const at = h + i * hour
    await db.antennaHour.create({
      data: {
        nodeId: replacement,
        at: new Date(at),
        summary: addHour(
          undefined,
          {
            at: at + 2700000,
            ssh: true,
            rxMbps: 1,
            txMbps: 1,
            rxBytes: 111 * (i + 1),
            txBytes: 1,
            seconds: 1,
          },
          'Link-A',
        ),
      },
    })
  }
  assert.equal((await between(30, 75)).history.length, 0)
  assert.deepEqual(
    (await between(0, 60)).history.map((v) => v.rxBytes),
    [111],
  )
  const path = { ...initialConfig, countTraffic: true, trafficGroup: 'Link-A' }
  await revise('edit', { name: 'test', config: path })
  await assert.rejects(
    send('discover', {
      ...form,
      host: '10.200.1.7',
      fingerprint: 'SHA256:' + 'b'.repeat(43),
      config: { ...path, trafficGroup: 'link-a' },
    }),
  )
  // Same MAC, different record. Only this specific unique-key conflict
  // must block the newcomer. Never move ownership to it.
  const twin = await send('discover', {
    ...form,
    host: '10.200.1.8',
    fingerprint: 'SHA256:' + 'c'.repeat(43),
  })
  const colliding = {
    ...fixture,
    async ssh() {
      return { ...(await fixture.ssh()), identity: (await current()).identity }
    },
  }
  await tick(db, 2, colliding, pollWindow(50))
  const blocked = await db.antennaNode.findUniqueOrThrow({ where: { id: twin.id } })
  assert.equal(blocked.state, 'BLOCKED')
  assert.equal(blocked.latest.issue, 'DUPLICATE')
  assert.equal(blocked.requestedBy, null)
  assert.equal(
    await db.antennaEvent.count({
      where: { nodeId: twin.id, kind: 'AUDIT', code: 'DUPLICATE', actor: access.scope.userId },
    }),
    1,
  )
  assert.equal((await current()).mac, mac)
  await send('archive', { id: twin.id, revision: blocked.revision })
  const beforeReport = await fleetSummary()
  await db.router.update({ where: { id: routerId }, data: { isActive: false } })
  const attempts = calls
  await run()
  assert.equal(calls, attempts)
  assert.equal((await current()).state, 'BLOCKED')
  assert.equal((await panel()).networks.length, 0)
  await revise('archive')
  assert.deepEqual(
    (await fleetSummary()).report.series.find((r) => r.at === h),
    beforeReport.report.series.find((r) => r.at === h),
  )
  console.log(
    'PASS archive isolation, RBAC, backup queue, changed firmware, disabled network, outbox retries, timing, hourly history, traffic path',
  )
  console.log(
    'PASS tenant scope, router rejection, credential vault, CRUD, queue race, hysteresis, dedupe, recovery, snapshots, pause and archive',
  )
} finally {
  const where = { node: { routerId } }
  for (const table of ['antennaSnapshot', 'antennaSample', 'antennaHour', 'antennaEvent'])
    await db[table].deleteMany({ where })
  await db.antennaNode.deleteMany({ where: { routerId } })
  await db.pppoeArea.deleteMany({ where: { id: areaId } })
  await db.router.deleteMany({ where: { id: routerId } })
  await db.$disconnect()
}
