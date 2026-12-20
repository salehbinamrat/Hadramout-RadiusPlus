// Disposable fixtures only. No physical devices, real credentials or outbound network.
import { randomBytes, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { execute, readPanel } from '../../src/server/antennas/service.ts'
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
  config: { site: 'تجربة', ping: true },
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
      nasname: '10.200.1.1',
      shortname: routerId,
      name: routerId,
      secret: password,
    },
  })
  await db.pppoeArea.create({ data: { id: areaId, name: areaId } })
  await assert.rejects(send('discover', { ...form, host: '10.200.1.1' }))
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
