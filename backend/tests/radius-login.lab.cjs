// Isolated MariaDB. No device I/O or activation charges.
'use strict'
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { randomUUID } = require('node:crypto')

test('RADIUS login checks on both sides of credential validation', async (t) => {
  const url = new URL(process.env.DATABASE_URL)
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes')
  assert.equal(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)
  assert.equal(url.host, '127.0.0.1:3306')
  assert.equal(url.pathname, '/phase_login_scope')
  assert.equal(url.search + url.hash, '')
  const { PrismaClient } = require('@prisma/client')
  const db = (globalThis.prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] }))
  let queries = 0
  db.$on('query', () => {
    queries++
  })
  t.after(() => db.$disconnect())
  const { POST: authorize } = require('@/app/api/radius/authorize/route')
  const { POST: finish } = require('@/app/api/radius/post-auth/route')
  for (const table of ['router', 'pppoeUser', 'hotspotVoucher', 'radusergroup']) {
    assert.equal(await db[table].count(), 0)
  }
  const id = randomUUID().slice(0, 10)
  const ip = '192.0.2.53',
    alias = '192.0.2.54',
    other = '192.0.2.55'
  const router = (key, nasname, ipAddress) =>
    db.router.create({
      data: { id: key, name: key, shortname: key, nasname, ipAddress, secret: randomUUID() },
    })
  const change = (data) => db.pppoeUser.update({ where: { id }, data })
  const check = async (handler, allowed, nasIp = ip, username = id) => {
    const response = await handler(
      new Request('http://127.0.0.1/api/radius', {
        method: 'POST',
        body: JSON.stringify({ username, nasIp, reply: 'Access-Accept' }),
      }),
    )
    if (allowed) assert.equal(response.status, 204)
    else {
      assert.equal(response.status, 200)
      assert.equal((await response.json())['control:Auth-Type'], 'Reject')
    }
  }
  const both = async (...args) => {
    await check(authorize, ...args)
    await check(finish, ...args)
  }
  await router(id, ip, alias)
  await router(id + 'b', other, other)
  await db.pppoeUser.create({
    data: { id, username: id, name: id, phone: '', routerId: id, password: randomUUID() },
  })

  await t.test(
    'ordinary login uses one database query per hook, accepts either alias and denies ambiguous sources',
    async () => {
      const start = queries
      await both(true)
      assert.equal(queries - start, 2)
      await both(true, alias)
      await both(false, other)
      await both(false, '')
      await both(false, ip, id + '-absent')
      await db.router.update({ where: { id: id + 'b' }, data: { nasname: ip, isActive: false } })
      await both(false)
      await both(true, alias)
      await db.router.update({ where: { id: id + 'b' }, data: { nasname: other, isActive: true } })
      await db.router.update({ where: { id }, data: { authMode: 'local' } })
      await both(false)
      await db.router.update({ where: { id }, data: { authMode: 'radius' } })
    },
  )
  await t.test('suspension, transfer or deactivation after authorization cancels acceptance', async () => {
    await check(authorize, true)
    await change({ status: 'suspended' })
    await check(finish, false)
    await change({ status: 'active' })
    await check(authorize, true)
    await change({ routerId: id + 'b' })
    await check(finish, false)
    await both(true, other)
    await change({ routerId: id })
    await check(authorize, true)
    await db.router.update({ where: { id }, data: { isActive: false } })
    await check(finish, false)
    await db.router.update({ where: { id }, data: { isActive: true } })
  })
  await t.test('expiry, exception, service promise and isolation keep their exact scopes', async () => {
    await change({ expiredAt: new Date(Date.now() - 60000) })
    await both(false)
    await change({ autoIsolationEnabled: false })
    await both(true)
    await change({ autoIsolationEnabled: true })
    const promise = await db.paymentPromise.create({
      data: { pppoeUserId: id, promiseDate: new Date(Date.now() + 60000) },
    })
    await check(authorize, true)
    await db.paymentPromise.delete({ where: { id: promise.id } })
    await check(finish, false)
    await change({ status: 'isolated' })
    await both(false)
    const group = await db.radusergroup.create({
      data: { username: id, groupname: 'isolir', nas_identifier: id },
    })
    await check(authorize, true)
    await db.radusergroup.update({ where: { id: group.id }, data: { nas_identifier: id + 'b' } })
    await check(finish, false)
    await db.radusergroup.delete({ where: { id: group.id } })
    await change({ status: 'active', expiredAt: null })
  })
  await t.test(
    'a conflicting card is never activated, existing cards retain routing and suspension rules',
    async () => {
      await check(authorize, true)
      await db.hotspotProfile.create({
        data: {
          id,
          name: id,
          costPrice: 100,
          sellingPrice: 200,
          speed: '1M/2M',
          validityUnit: 'DAYS',
          validityValue: 1,
        },
      })
      await db.hotspotVoucher.create({
        data: { id, code: id, profileId: id, routerId: id, voucherType: 'username_only' },
      })
      await both(false)
      const card = await db.hotspotVoucher.findUniqueOrThrow({ where: { id } })
      assert.equal(card.firstLoginAt, null)
      await db.pppoeUser.delete({ where: { id } })
      await both(false, other)
      const now = new Date()
      await db.hotspotVoucher.update({
        where: { id },
        data: {
          status: 'ACTIVE',
          firstLoginAt: now,
          expiresAt: new Date(+now + 3600000),
        },
      })
      const pass = await authorize(
        new Request('http://127.0.0.1/api/radius', {
          method: 'POST',
          body: JSON.stringify({ username: id, nasIp: ip }),
        }),
      )
      const reply = await pass.json()
      assert.equal(reply['control:Auth-Type'], 'Accept')
      assert.equal(reply['reply:Mikrotik-Rate-Limit'], '1M/2M')
      await check(finish, true)
      await db.hotspotVoucher.update({ where: { id }, data: { pausedAt: now } })
      await both(false)
      assert.equal(await db.transaction.count(), 0)
    },
  )
})
