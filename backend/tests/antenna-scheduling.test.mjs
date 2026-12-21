import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pollWindow, startGap } from '../src/server/antennas/poll-window.ts'

test('start spacing is opt-in, bounded and rejects malformed values', () => {
  assert.equal(startGap(undefined), 0)
  for (const n of [0, 1, 250, 1000]) assert.equal(startGap(String(n)), n)
  for (const v of ['-1', '1.5', '1e2', '2000', 'abc', ' 1']) {
    assert.throws(() => startGap(v), /INVALID_START_GAP/)
  }
})

test('a late timer cannot release a burst, even across consecutive windows', async () => {
  let now = 0
  const starts = []
  const collect = pollWindow(250, () => false, {
    now: () => now,
    sleep: async (ms) => {
      now += ms + (now === 0 ? 400 : 0)
    },
  })
  const read = async () => {
    starts.push(now)
    return true
  }
  assert.deepEqual(await collect([1, 2, 3], 1, read), { completed: 3, failed: 0 })
  await collect([4], 1, read)
  assert.deepEqual(starts, [0, 650, 900, 1150])
})

test('no early lease, no further starts during shutdown, slow work does not extend admissions', async () => {
  let now = 0,
    stopped = false,
    starts = 0
  const collect = pollWindow(500, () => stopped, {
    now: () => now,
    sleep: async (ms) => {
      now += ms
      stopped = true
    },
  })
  const actual = await collect([1, 2, 3], 1, async () => {
    starts++
    return true
  })
  assert.equal(actual.completed, 1)
  assert.equal(starts, 1)
  stopped = false
  const next = await collect([2, 3], 1, async () => {
    now += 2200
    return true
  })
  assert.equal(next.completed, 1)
})

test('parallel starts obey the cap, recheck the clock and wait for active leases after a failure', async () => {
  let now = 0,
    active = 0,
    peak = 0
  const waiting = [],
    starts = []
  const collect = pollWindow(100, () => false, {
    now: () => now,
    sleep: (ms) => new Promise((resolve) => waiting.push({ due: now + ms, resolve })),
  })
  const result = collect(
    Array.from({ length: 12 }, (_, i) => i),
    3,
    async (row) => {
      starts.push(now)
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => waiting.push({ due: now + 225, resolve }))
      active--
      if (row === 0) throw Error('failed read')
      return row !== 4
    },
  )
  for (let i = 0; waiting.length && i < 100; i++) {
    now = Math.min(...waiting.map((w) => w.due))
    for (const w of waiting.filter((w) => w.due <= now)) {
      waiting.splice(waiting.indexOf(w), 1)
      w.resolve()
    }
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.deepEqual(await result, { completed: 6, failed: 1 })
  assert.equal(active, 0)
  assert.equal(peak, 3)
  assert.equal(starts.length, 8)
  assert.ok(starts.every((at, i) => !i || at - starts[i - 1] >= 100))
})

test('a temporary policy database failure defers before credentials, device I/O or state changes', async (t) => {
  const { sample } = await import('../src/server/antennas/worker.ts')
  const previous = process.env.ANTENNA_MANAGEMENT_NETWORKS
  t.after(() => {
    if (previous === undefined) delete process.env.ANTENNA_MANAGEMENT_NETWORKS
    else process.env.ANTENNA_MANAGEMENT_NETWORKS = previous
  })
  process.env.ANTENNA_MANAGEMENT_NETWORKS = JSON.stringify({ lab: { cidrs: ['10.5.0.0/24'] } })
  const unexpected = t.mock.fn()
  const db = {
    $queryRaw: async () => {
      throw Error('offline')
    },
    $transaction: unexpected,
  }
  const row = { address: '10.5.0.2', routerId: 'lab', areaId: 'scope', config: { site: 'lab', ping: true } }
  await assert.rejects(sample(db, row, { ping: unexpected, ssh: unexpected }, unexpected), /offline/)
  assert.equal(unexpected.mock.callCount(), 0)
})
