import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loginPolicy } from '../src/server/services/radius/login-policy.ts'

const source = '192.0.2.7'
const row = {
  nasId: 'nas',
  authMode: 'radius',
  isActive: true,
  voucherId: null,
  voucherRouter: null,
  userId: 'u',
  userRouter: 'nas',
  status: 'active',
  expiredAt: null,
  autoIsolationEnabled: true,
}
const decide = (changes) => loginPolicy({ $queryRaw: async () => [{ ...row, ...changes }] }, 'u', source)

test('invalid or missing inputs never trigger a login lookup, ambiguous rows fail closed', async () => {
  const unexpected = () => assert.fail('no query expected')
  for (const [username, ip] of [
    ['', source],
    ['u', undefined],
    ['u', 'not-a-nas'],
  ]) {
    assert.equal((await loginPolicy({ $queryRaw: unexpected }, username, ip)).kind, 'deny')
  }
  for (const rows of [[], [row, { ...row, isActive: false }]]) {
    assert.equal((await loginPolicy({ $queryRaw: async () => rows }, 'u', source)).kind, 'deny')
  }
})

test('MariaDB flags and dates must have a known interpretation before granting access', async () => {
  for (const isActive of [true, 1, 1n]) {
    assert.equal((await decide({ isActive })).kind, 'subscriber')
  }
  for (const autoIsolationEnabled of [false, 0, 0n]) {
    assert.equal((await decide({ autoIsolationEnabled, expiredAt: new Date(0) })).kind, 'subscriber')
  }
  for (const changes of [
    { autoIsolationEnabled: null },
    { autoIsolationEnabled: '0' },
    { isActive: 2n },
    { expiredAt: new Date(NaN) },
    { expiredAt: '2026-01-01' },
    { userRouter: 'other' },
    { voucherId: 'collision' },
    { status: 'unknown' },
    { isActive: 0 },
  ])
    assert.equal((await decide(changes)).kind, 'deny')
})

test('an unassigned record still requires a unique active RADIUS NAS', async () => {
  assert.equal((await decide({ userRouter: null })).kind, 'subscriber')
  const card = { userId: null, userRouter: null, voucherId: 'v' }
  assert.deepEqual(await decide(card), { kind: 'voucher', voucher: { id: 'v', routerId: null } })
  assert.equal((await decide({ ...card, authMode: 'local' })).kind, 'deny')
  assert.equal((await decide({ ...card, voucherRouter: 'other' })).kind, 'deny')
})
