// Disposable migrated DB only. No worker, device or network services are started.
'use strict'
const assert = require('node:assert/strict')
const { test } = require('node:test')

test('bounded retention keeps open incidents and recent recovery recipients', async (t) => {
  const url = new URL(process.env.DATABASE_URL)
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes')
  assert.equal(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)
  assert.equal(url.host, '127.0.0.1:3306')
  assert.equal(url.pathname, '/phase_antenna_retention')
  assert.equal(url.search + url.hash, '')
  const { prisma: db } = require('@/server/db/client')
  const { prune } = require('@/server/antennas/retention')
  t.after(() => db.$disconnect())
  assert.equal(await db.antennaNode.count(), 0)
  const now = Date.UTC(2026, 11, 21)
  const ago = (days, offset = 0) => new Date(now - days * 86400000 - offset)
  const nodeId = 'retention'
  const rows = (factory) => Array.from({ length: 501 }, (_, i) => factory(i + 1))
  await db.antennaNode.create({
    data: {
      id: nodeId,
      name: nodeId,
      areaId: nodeId,
      routerId: nodeId,
      address: '192.0.2.9',
      fingerprint: 'fixture',
      vault: '',
      config: {},
      state: 'ARCHIVED',
    },
  })
  for (const [table, days, key] of [
    ['antennaSample', 2, 'metrics'],
    ['antennaHour', 120, 'summary'],
  ]) {
    const item = (i) => ({ nodeId, at: ago(days, i), [key]: {} })
    await db[table].createMany({ data: [item(0), ...rows(item)] })
  }
  for (const kind of ['RECOVERY', 'CHANGE', 'SYSLOG', 'ALERT']) {
    const item = (i) => ({
      nodeId,
      kind,
      code: 'OLD',
      at: ago(181, i),
      ...(kind === 'ALERT' ? { resolved: ago(180, i) } : {}),
    })
    await db.antennaEvent.createMany({ data: rows(item) })
  }
  const preserved = [
    { kind: 'ALERT', code: 'OPEN', activeKey: 'open' },
    { kind: 'ALERT', code: 'BOUNDARY', resolved: ago(180) },
    { kind: 'ALERT', code: 'RECENT', resolved: ago(1), context: { sent: ['lab'] } },
    { kind: 'AUDIT', code: 'READ_OK' },
    { kind: 'PATH', code: 'PATH' },
    { kind: 'RECOVERY', code: 'EDGE', at: ago(180) },
  ]
  await db.antennaEvent.createMany({ data: preserved.map((entry) => ({ nodeId, at: ago(300), ...entry })) })
  for (const expected of [1, 0, 0]) {
    assert.equal(await prune(db, now), expected > 0)
    for (const table of ['antennaSample', 'antennaHour']) {
      assert.equal(await db[table].count(), expected + 1)
    }
    for (const kind of ['RECOVERY', 'CHANGE', 'SYSLOG', 'ALERT']) {
      assert.equal(await db.antennaEvent.count({ where: { kind, code: 'OLD' } }), expected)
    }
    assert.equal(await db.antennaEvent.count(), preserved.length + 4 * expected)
  }
  const recent = await db.antennaEvent.findFirstOrThrow({ where: { code: 'RECENT' } })
  assert.deepEqual(recent.context, { sent: ['lab'] })
  assert.equal(+(await db.antennaSample.findFirstOrThrow()).at, +ago(2))
  assert.equal(+(await db.antennaHour.findFirstOrThrow()).at, +ago(120))
})
