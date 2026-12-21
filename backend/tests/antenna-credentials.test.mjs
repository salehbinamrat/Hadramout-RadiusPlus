import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { bind, keys, withWorkerCredentials } from '../src/server/antennas/store.ts'

function configure(t) {
  const old = process.env.SECRETS_ENCRYPTION_KEY
  t.after(() => {
    if (old === undefined) delete process.env.SECRETS_ENCRYPTION_KEY
    else process.env.SECRETS_ENCRYPTION_KEY = old
  })
  process.env.SECRETS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')
}

test('one asynchronous derivation per active batch, no cross-device or stale reads', async (t) => {
  configure(t)
  const rows = ['first', 'second'].map((id) => ({
    id,
    vault: bind(id, { username: id, password: crypto.randomUUID() }),
  }))
  const expected = rows.map(keys)
  const derive = t.mock.method(crypto, 'scrypt')
  const sync = t.mock.method(crypto, 'scryptSync')
  await withWorkerCredentials(async () => {})
  assert.equal(derive.mock.callCount(), 0)
  let retained
  await withWorkerCredentials(async (read) => {
    retained = read
    await assert.rejects(read({ ...rows[0], vault: 'unencrypted' }))
    assert.equal(derive.mock.callCount(), 0)
    assert.deepEqual(await Promise.all(rows.map(read)), expected)
    await assert.rejects(read({ ...rows[0], vault: rows[1].vault }))
    await assert.rejects(read({ ...rows[0], vault: rows[0].vault.slice(0, -5) }))
    assert.deepEqual(await read(rows[1]), expected[1])
    assert.equal(derive.mock.callCount(), 1)
  })
  await assert.rejects(retained(rows[0]))
  await withWorkerCredentials(async (read) => {
    assert.deepEqual(await read(rows[0]), expected[0])
  })
  assert.equal(derive.mock.callCount(), 2)
  assert.equal(sync.mock.callCount(), 0)
})

test('key changes fail closed inside a batch and the next collection reads the rotated vault', async (t) => {
  configure(t)
  const value = { username: 'lab', password: crypto.randomUUID() }
  const row = { id: 'A', vault: bind('A', value) }
  let retained
  await assert.rejects(
    withWorkerCredentials(async (read) => {
      retained = read
      assert.deepEqual(await read(row), value)
      process.env.SECRETS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')
      await read(row)
    }),
    /expired/,
  )
  await assert.rejects(retained(row))
  await withWorkerCredentials(async (read) => {
    await assert.rejects(read(row))
    assert.deepEqual(await read({ id: 'A', vault: bind('A', value) }), value)
  })
})
