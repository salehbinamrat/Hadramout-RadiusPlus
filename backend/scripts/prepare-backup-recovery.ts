// Offline DBA handoff. This program has no production database connection.
import { lstat, open, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { openArchive } from '../src/server/crypto/backup-stream'
import { verifyCopy, withRestoreWorkspace } from '../src/server/services/backup-mariadb'

async function prepare() {
  const [file, sha256, schema, output] = process.argv.slice(2)
  if (process.getuid?.() === 0 || !file || !output?.endsWith('.sql') ||
    ![sha256, schema].every(d => /^[a-f0-9]{64}$/.test(d))) {
    throw Error('usage: prepare-backup-recovery.ts ARCHIVE SQL_SHA256 SCHEMA_SHA256 NEW_FILE.sql')
  }
  const parent = await lstat(dirname(resolve(output)))
  if (!parent.isDirectory() || parent.uid !== process.getuid?.() || (parent.mode & 0o077)) {
    throw Error('Use a private recovery directory (0700).')
  }
  const archive = await openArchive(file)
  try {
    const exportTo = await open(output, 'wx', 0o600)
    try {
      const proof = await withRestoreWorkspace(dir =>
        verifyCopy(dir, archive, file.toLowerCase(), schema, { sha256, exportTo }))
      console.log(JSON.stringify(proof))
    } catch (err) {
      await unlink(output)
      throw err
    } finally {
      await exportTo.close()
    }
  } finally {
    await archive.close()
  }
}

prepare().catch(() => {
  console.error('تعذّر إعداد ملف الاستعادة. تحقق من الحساب والصلاحيات والمسار والبصمتين.')
  process.exitCode = 1
})
