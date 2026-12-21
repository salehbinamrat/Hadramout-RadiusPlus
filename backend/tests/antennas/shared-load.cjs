// Loaded only by the isolated RADIUS fixture while its REST handlers are live.
'use strict'
const assert = require('node:assert/strict')
const { spawn, execFile } = require('node:child_process')
const { existsSync, readdirSync } = require('node:fs')
const { createInterface } = require('node:readline')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { promisify } = require('node:util')

const measured = 1200,
  warmed = 40

async function series(db, outcomes) {
  const mixed = process.env.ANTENNA_LAB_ACCOUNTING === 'yes'
  const start = await db.radpostauth.count()
  const startSessions = mixed ? await db.radacct.count() : 0
  assert.equal(outcomes.length, 0)
  const { stdout } = await promisify(execFile)('python3', ['-B', join(__dirname, 'radius-timing.py')], {
    timeout: 90000,
    maxBuffer: 8192,
  })
  const record = JSON.parse(stdout)
  assert.equal(record.n, measured)
  for (const key of ['p50_us', 'p95_us', 'p99_us', 'max_us'])
    assert.ok(Number.isFinite(record[key]) && record[key] > 0)
  const expected = measured + warmed
  const auth = outcomes.filter(([route]) => route !== 'accounting')
  assert.equal(auth.length, expected * 2)
  for (let i = 0; i < auth.length; i += 2) {
    assert.deepEqual(auth[i], ['authorize', 204])
    assert.deepEqual(auth[i + 1], ['post-auth', 204])
  }
  const packets = outcomes.filter(([route]) => route === 'accounting')
  assert.equal(packets.length, mixed ? 240 : 0)
  if (mixed) {
    assert.equal(record.accounting.n, packets.length)
    assert.ok(packets.every(([, status]) => status === 204))
    const [usage] = await db.$queryRaw`
      SELECT COUNT(*) AS entries, COUNT(DISTINCT acctsessionid) AS sessions,
             SUM(CASE WHEN username = 'phase5a' AND acctstoptime IS NOT NULL
                      AND acctsessiontime = 120 AND acctinputoctets = 2000 AND acctoutputoctets = 1000
                      THEN 0 ELSE 1 END) AS invalid
      FROM radacct`
    assert.equal(Number(usage.entries), startSessions + 60)
    assert.equal(Number(usage.sessions), startSessions + 60)
    assert.equal(Number(usage.invalid), 0)
  }
  outcomes.length = 0
  const [total] = await db.$queryRaw`
    SELECT COUNT(*) AS entries,
      SUM(CASE WHEN LENGTH(pass) = 0 AND username = 'phase5a' AND authdate IS NOT NULL THEN 0 ELSE 1 END) AS invalid
    FROM radpostauth`
  assert.equal(Number(total.entries), start + expected)
  assert.equal(Number(total.invalid), 0)
  return record
}

module.exports = async function compare(db, outcomes) {
  assert.ok(existsSync('/.dockerenv'))
  assert.deepEqual(readdirSync('/sys/class/net'), ['lo'])
  for (const flag of ['ANTENNA_DISPOSABLE', 'V24_DISPOSABLE_DB', 'ANTENNA_LAB_SHARED'])
    assert.equal(process.env[flag], 'yes')
  const url = new URL(process.env.DATABASE_URL)
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.host, '127.0.0.1:3306')
  assert.equal(url.pathname, '/phase_radsql')
  assert.equal(url.search + url.hash, '')
  assert.ok([undefined, 'yes'].includes(process.env.ANTENNA_LAB_ACCOUNTING))
  const count = process.env.ANTENNA_LAB_COUNT
  assert.ok(['100', '500', '1000'].includes(count))
  const parallelism = process.env.ANTENNA_LAB_CONCURRENCY
  assert.match(parallelism, /^[1-8]$/)
  const gap = process.env.ANTENNA_START_GAP_MS ?? '0'
  assert.match(gap, /^(0|[1-9]\d{0,2}|1000)$/)
  assert.equal(await db.radpostauth.count(), 5)
  const peak = async () => {
    const [row] = await db.$queryRaw`
      SELECT VARIABLE_VALUE AS connections FROM information_schema.GLOBAL_STATUS
      WHERE VARIABLE_NAME = 'MAX_USED_CONNECTIONS'`
    assert.ok(Number(row.connections) > 0)
    return Number(row.connections)
  }
  const before = await series(db, outcomes)
  const peakBefore = await peak()
  // Never expose child stderr or queries (connection parameters may be present).
  const child = spawn('nice', ['-n', '12', process.execPath, join(__dirname, 'load.lab.mjs')], {
    env: { ...process.env, ANTENNA_LAB_LINK: 'PtP', MALLOC_ARENA_MAX: '2' },
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 1800000,
  })
  const closed = new Promise((resolve) => {
    child.once('error', () => resolve(-1))
    child.once('close', (code) => resolve(code))
  })
  let started = false,
    finished = false,
    report,
    during
  try {
    const lines = createInterface({ input: child.stdout })
    const ready = new Promise((resolve) => {
      lines.on('line', (line) => {
        if (line === 'SWEEP_START') {
          started = true
          resolve()
        }
        if (line === 'SWEEP_END') finished = true
        if (line.startsWith('{')) report = line
      })
    })
    await Promise.race([ready, closed])
    await wait(2000)
    assert.ok(started && !finished && child.exitCode === null)
    during = await series(db, outcomes)
    assert.ok(!finished && child.exitCode === null, 'Sweep ended during the probe. Use a larger cohort.')
    assert.equal(await closed, 0)
    assert.ok(finished && report)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  }
  const worker = JSON.parse(report)
  assert.equal(worker.count, Number(count))
  assert.equal(worker.alerts, worker.count)
  assert.equal(worker.sessions, worker.count)
  assert.equal(worker.lost, 0)
  assert.ok(worker.queryCount > 0)
  assert.ok(worker.sshStartP95Ms > 0 && worker.sshStartP95Ms <= worker.lastSshStartMs)
  const peakAfter = await peak()
  const after = await series(db, outcomes)
  return {
    maxUsedConnections: { before: peakBefore, throughSweep: peakAfter },
    parallelism: Number(parallelism),
    startGapMs: Number(gap),
    worker,
    before,
    during,
    after,
    acceptedWithWarmup: 3 * (measured + warmed),
    p95ChangePercent: Number(((during.p95_us / before.p95_us - 1) * 100).toFixed(2)),
  }
}
