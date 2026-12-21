// Run as an unprivileged OS account with a fully migrated disposable MariaDB
// seeded from scripts/phase5a/database-fixtures.sql. No connection to a router.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { withScratchFile } from '../src/server/crypto/backup-stream.ts'
import { dumpDatabase, liveSchema, verifyCopy, withRestoreWorkspace } from '../src/server/services/backup-mariadb.ts'

test('Real encrypted dump, isolated import, failed SQL and offline re-export', async () => {
  const uri = new URL(process.env.DATABASE_URL)
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes')
  assert.equal(uri.hostname, '127.0.0.1')
  assert.equal(uri.pathname, '/phase_audit_restore')
  process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString('hex')
  const schema = await liveSchema()
  assert.match(schema, /^[0-9a-f]{64}$/)
  await withRestoreWorkspace(dir => withScratchFile(dir, async file => {
    const { sha256 } = await dumpDatabase(dir, file, true)
    await withScratchFile(dir, async exportTo => {
      const proof = await verifyCopy(dir, file, '.enc', schema, { sha256, exportTo })
      assert.equal(proof.encrypted, true)
      assert.deepEqual(proof.counts, {subscribers:1, invoices:2, payments:1, transactions:1, cards:2, sessions:1})
      const output = await exportTo.readFile({ encoding: 'utf8' })
      assert.match(output, /مشترك تجريبي/)
      assert.doesNotMatch(output, /^DROP TABLE/im)
      const copied = await withRestoreWorkspace(tmp => verifyCopy(tmp, exportTo, '.sql', schema))
      assert.deepEqual(copied.counts, proof.counts)
    })
  }))
  await withRestoreWorkspace(dir => withScratchFile(dir, async file => {
    await file.writeFile('-- MariaDB dump\nCREATE TABLE partial(id INT);\nCREATE TABLE broken (\n-- Dump completed on 2026-12-19\n')
    await assert.rejects(verifyCopy(dir, file, '.sql', schema), /MariaDB/)
  }))
  await withRestoreWorkspace(dir => withScratchFile(dir, async file => {
    await file.writeFile('-- MariaDB dump\nCREATE TABLE partial(id INT);\n-- Dump completed on 2026-12-19\n')
    await assert.rejects(verifyCopy(dir, file, '.sql', schema), /مخطط/)
  }))
  assert.equal(await liveSchema(), schema)
})
