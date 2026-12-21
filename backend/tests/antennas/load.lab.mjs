// One cold sweep for each cohort with the real queue, vault, alert and MariaDB
// paths. All IPs and RF values are synthetic. The injected adapter dials only
// one pinned loopback SSH fixture. This does not establish a field poll rate.
import assert from 'node:assert/strict'
import { createHash, randomUUID, randomBytes } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import ssh2 from 'ssh2'
import { PrismaClient } from '@prisma/client'
import { pollWindow, startGap } from '../../src/server/antennas/poll-window.ts'
import { tick } from '../../src/server/antennas/worker.ts'
import { bind } from '../../src/server/antennas/store.ts'
import { ssh, fingerprint } from '../../src/server/antennas/transport.ts'
import { config } from '../../src/server/antennas/policy.ts'
const url = new URL(process.env.DATABASE_URL)
assert.equal(url.hostname, '127.0.0.1')
const shared = process.env.ANTENNA_LAB_SHARED === 'yes'
if (shared) {
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes')
  assert.ok(existsSync('/.dockerenv'))
  assert.deepEqual(readdirSync('/sys/class/net'), ['lo'])
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.host, '127.0.0.1:3306')
  assert.equal(url.pathname, '/phase_radsql')
  assert.equal(url.search + url.hash, '')
} else assert.equal(url.pathname, '/antenna_lab')
const gap = startGap(process.env.ANTENNA_START_GAP_MS)
assert.equal(process.env.ANTENNA_DISPOSABLE, 'yes')
// Reproduce an individual cohort at a lower concurrency without changing
// the production worker or the default full lab sweep.
const sizes = [10, 50, 100, 500, 1000]
const countOverride = process.env.ANTENNA_LAB_COUNT
const parallelism = Number(process.env.ANTENNA_LAB_CONCURRENCY ?? 8)
assert.ok(Number.isInteger(parallelism) && parallelism >= 1 && parallelism <= 8)
assert.ok(countOverride === undefined || sizes.map(String).includes(countOverride))
const db =
  globalThis.antennaFixtureDb ?? new PrismaClient(shared ? { log: [{ level: 'query', emit: 'event' }] } : {})
let queries = 0
if (shared) {
  db.$on('query', () => {
    queries++
  })
  assert.equal(await db.router.count(), 1)
  assert.equal(await db.router.count({ where: { id: 'loopback-lab', ipAddress: '127.0.0.1' } }), 1)
}
assert.equal(await db.antennaNode.count(), 0)
const key = ssh2.utils.generateKeyPairSync('ed25519'),
  password = randomBytes(24).toString('hex')
const pin = fingerprint(ssh2.utils.parseKey(key.private).getPublicSSH())
let sessions = 0,
  open = 0,
  peak = 0,
  times = []
const server = new ssh2.Server({ hostKeys: [key.private] }, (client) => {
  sessions++
  open++
  peak = Math.max(peak, open)
  let id
  client.on('error', () => {}).on('close', () => open--)
  client
    .on('authentication', (ctx) => {
      if (ctx.method !== 'password' || ctx.password !== password) return ctx.reject(['password'])
      id = Number(ctx.username)
      ctx.accept()
    })
    .on('ready', () =>
      client.on('session', (accept) =>
        accept().on('exec', (accept, reject, info) => {
          const mac = 'EA:00:00:00:' + id.toString(16).padStart(4, '0').match(/../g).join(':')
          const rows = {
            'cat /etc/board.info': 'board.name=LiteBeam 5AC\nboard.hwaddr=' + mac,
            'cat /etc/version': 'WA.v8.7.22.100',
            'mca-status': 'mode=station,signal=-82,noise=-96',
            'cat /proc/uptime': '300.00 30.00',
            'cat /proc/net/dev': 'ath0: 128 0 0 0 0 0 0 0 256 0 0 0 0 0 0 0',
          }
          if (!Object.hasOwn(rows, info.command)) return reject()
          const stream = accept()
          stream.write(rows[info.command])
          stream.exit(0)
          stream.end()
        }),
      ),
    )
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const routerId = randomUUID(),
  areaId = randomUUID()
process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString('hex')
process.env.ANTENNAS_ENABLED = 'lab'
process.env.ANTENNA_MANAGEMENT_NETWORKS = JSON.stringify({ [routerId]: { cidrs: ['10.225.0.0/16'] } })
const prepared = []
const collected = []
const starts = []
const finishById = new Map()
const fixture = {
  async ssh(target) {
    const begin = performance.now()
    if (shared) starts.push(begin)
    const data = await ssh({
      ...target,
      address: '127.0.0.1',
      fingerprint: pin,
      config: { ...target.config, port: server.address().port },
    })
    const received = performance.now()
    collected.push(received)
    if (gap) finishById.set(prepared[Number(target.credentials.username) - 1].id, received)
    times.push(performance.now() - begin)
    return data
  },
}
async function size() {
  const rows = await db.$queryRawUnsafe(
    "SELECT SUM(data_length+index_length) AS bytes FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name LIKE 'antenna_%'",
  )
  return Number(rows[0].bytes)
}
try {
  await db.router.create({
    data: {
      id: routerId,
      name: routerId,
      ipAddress: '10.225.200.1',
      nasname: '10.225.200.1',
      shortname: routerId,
      secret: password,
    },
  })
  await db.pppoeArea.create({ data: { id: areaId, name: areaId } })
  const link = process.env.ANTENNA_LAB_LINK === 'PtP' ? 'PtP' : 'unknown'
  const options = config.parse({ site: 'lab', poll: 3600, link })
  for (const count of countOverride ? [Number(countOverride)] : sizes) {
    while (prepared.length < count) {
      const i = prepared.length + 1,
        id = randomUUID()
      prepared.push({
        id,
        routerId,
        areaId,
        address: '10.225.' + Math.floor(i / 250) + '.' + ((i % 250) + 1),
        name: 'lab-' + i,
        config: options,
        fingerprint: 'SHA256:' + createHash('sha256').update(id).digest('base64').slice(0, 43),
        vault: bind(id, { username: String(i), password }),
      })
    }
    await db.antennaNode.createMany({ data: prepared })
    const persisted = []
    const pace = pollWindow(gap)
    const window = gap
      ? (rows, limit, read) =>
          pace(rows, limit, async (row) => {
            const ok = await read(row)
            if (ok) persisted.push(performance.now() - finishById.get(row.id))
            return ok
          })
      : undefined
    queries = 0
    starts.length = 0
    if (shared) console.log('SWEEP_START')
    const begin = performance.now(),
      cpu = process.cpuUsage()
    sessions = 0
    peak = 0
    times = []
    let rss = process.memoryUsage().rss
    const commits = []
    while (await tick(db, parallelism, fixture, window)) {
      // Upper bound from completed SSH to batch settlement, including DB commit.
      // This does not measure an external Web Push delivery.
      const settled = performance.now()
      for (const received of collected.splice(0)) commits.push(settled - received)
      rss = Math.max(rss, process.memoryUsage().rss)
    }
    const queryCount = queries
    if (shared) {
      console.log('SWEEP_END')
      assert.equal(starts.length, count)
    }
    if (gap) {
      assert.equal(persisted.length, count)
      assert.ok(persisted.every(Number.isFinite))
      persisted.sort((a, b) => a - b)
      finishById.clear()
    }
    commits.sort((a, b) => a - b)
    const elapsed = performance.now() - begin,
      used = process.cpuUsage(cpu)
    const samples = await db.antennaSample.count({ where: { node: { routerId, state: 'ONLINE' } } })
    const alerts = await db.antennaEvent.count({ where: { node: { routerId }, code: 'WEAK' } })
    times.sort((a, b) => a - b)
    console.log(
      JSON.stringify({
        count,
        // All rows are due together. This includes queueing, policy and credential
        // checks before SSH, not the network round-trip or time to commit.
        ...(shared
          ? {
              queryCount,
              sshStartP95Ms: Math.ceil(starts[Math.ceil(count * 0.95) - 1] - begin),
              lastSshStartMs: Math.ceil(starts.at(-1) - begin),
            }
          : {}),
        ...(gap ? { startGapMs: gap, savedP95Ms: Math.ceil(persisted[Math.ceil(count * 0.95) - 1]) } : {}),
        elapsedMs: Math.round(elapsed),
        cpuMs: Math.round((used.user + used.system) / 1000),
        rssMiB: Math.ceil(rss / 1048576),
        sessions,
        peak,
        p95Ms: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
        alertCommitUpperP95Ms: Math.ceil(commits[Math.ceil(commits.length * 0.95) - 1]),
        lost: count - samples,
        alerts,
        allocatedBytes: await size(),
      }),
    )
    assert.equal(samples, count)
    assert.equal(alerts, count)
    if (link === 'PtP') {
      const tagged = await db.antennaSample.findMany({
        where: { node: { routerId } },
        select: { metrics: true },
      })
      assert.equal(new Set(tagged.map(({ metrics }) => metrics.fieldSeries)).size, count)
      assert.ok(
        tagged.every(
          ({ metrics }) =>
            metrics.fieldLink === link && metrics.radioAt > 0 && /^[0-9a-f]{32}$/.test(metrics.fieldSeries),
        ),
      )
    }
    for (const table of ['antennaEvent', 'antennaSample', 'antennaHour'])
      await db[table].deleteMany({ where: { node: { routerId } } })
    await db.antennaNode.deleteMany({ where: { routerId } })
  }
} finally {
  server.close()
  await db.pppoeArea.deleteMany({ where: { id: areaId } })
  await db.router.deleteMany({ where: { id: routerId } })
  await db.$disconnect()
}
