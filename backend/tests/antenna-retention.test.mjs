import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prune, retentionQueue } from '../src/server/antennas/retention.ts'

test('retention caps each write and excludes active, recently resolved and audit records', async () => {
  const calls = []
  const record = async ({ where, limit }) => {
    assert.equal(limit, 500)
    calls.push(where)
    return { count: where.kind === 'SYSLOG' ? 500 : 0 }
  }
  const table = { deleteMany: record }
  const db = { antennaSample: table, antennaHour: table, antennaEvent: table }
  const day = 86400000
  const age = (days) => ({ lt: new Date((365 - days) * day) })
  assert.equal(await prune(db, 365 * day), true)
  assert.deepEqual(calls, [
    { at: age(2) },
    { at: age(120) },
    { kind: 'ALERT', resolved: age(180), at: age(180), activeKey: null },
    ...['RECOVERY', 'SYSLOG', 'CHANGE'].map((kind) => ({
      kind,
      resolved: null,
      at: age(180),
      activeKey: null,
    })),
  ])
})

test('one nonblocking cleanup at a time, backlog pacing, shutdown drain and failure backoff', async () => {
  let now = 0,
    runs = 0
  const pending = Promise.withResolvers()
  const warnings = []
  const queue = retentionQueue(
    async () => {
      runs++
      if (runs === 1) return pending.promise
      if (runs === 2) throw Error('sensitive failure')
      return false
    },
    () => now,
    (...args) => warnings.push(args),
  )
  queue.start()
  await Promise.resolve()
  now += 120000
  queue.start()
  assert.equal(runs, 1)
  const waiting = queue.drain()
  pending.resolve(true)
  await waiting
  for (const [elapsed, expected] of [
    [4999, 1],
    [1, 2],
    [59999, 2],
    [1, 3],
    [59999, 3],
    [1, 4],
  ]) {
    now += elapsed
    queue.start()
    await queue.drain()
    assert.equal(runs, expected)
  }
  assert.deepEqual(warnings, [[]])
})
