import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { gzipSync } from 'node:zlib'
import { decryptBackupBuffer, encryptBackupBuffer } from '../src/server/crypto/backup-crypto.ts'
import { withScratchFile, readBackup, writeBackup } from '../src/server/crypto/backup-stream.ts'
import { verifyCopy, withRestoreWorkspace } from '../src/server/services/backup-mariadb.ts'
import { saveBackupUpload } from '../src/server/services/backup-upload.ts'

test('Backup files remain private and compatible with HRBK1 across key rotations', async () => {
  const value = randomBytes(300000)
  const old = randomBytes(32).toString('hex')
  process.env.BACKUP_ENCRYPTION_KEY = old
  await withRestoreWorkspace(async dir => {
    await withScratchFile(dir, async out => {
      await writeBackup(dir, Readable.from(value), out, true)
      const bytes = await out.readFile()
      assert.deepEqual(decryptBackupBuffer(bytes, old).plainSql, value)
      assert.deepEqual(await readdir(dir), [])
    })
    const { encrypted, plaintextSha256 } = encryptBackupBuffer(value, old)
    process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString('hex')
    process.env.BACKUP_ENCRYPTION_LEGACY_KEYS = old
    await withScratchFile(dir, async archive => {
      await archive.writeFile(encrypted)
      const proof = await readBackup(dir, archive, '.enc')
      assert.equal(proof.sha256, plaintextSha256)
      assert.equal(proof.verifiedBytes, value.length)
      await archive.truncate(encrypted.length - 5)
      await assert.rejects(readBackup(dir, archive, '.enc'))
    })
    assert.deepEqual(await readdir(dir), [])
  })
})

test('Backup preview streams exactly one file, rejects mixed versions and truncated SQL', async () => {
  const sql = Buffer.from('-- MariaDB dump of disposable example - truncated file for testing detection\nCREATE TABLE example (id INTEGER,\n')
  const form = (...fields) => {
    const fd = new FormData()
    for (const field of fields) fd.append(field, new Blob([gzipSync(sql)]), 'copy.sql.gz')
    return new Request('https://example.test', {method:'POST', body: fd})
  }
  await withRestoreWorkspace(async dir => {
    await withScratchFile(dir, async archive => {
      const suffix = await saveBackupUpload(form('preview'), dir, archive)
      assert.equal(suffix, '.gz')
      assert.equal((await readBackup(dir, archive, suffix)).verifiedBytes, 111)
      await assert.rejects(verifyCopy(dir, archive, suffix, 'irrelevant'), /خاتمة/)
    })
    for (const fields of [['file'], ['preview','preview'], ['other']]) {
      await assert.rejects(withScratchFile(dir, fd => saveBackupUpload(form(...fields), dir, fd)))
    }
    assert.deepEqual(await readdir(dir), [])
  })
})
