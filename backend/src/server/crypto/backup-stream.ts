import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, statfs, unlink, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { deriveBackupKey, getCandidateDecryptionKeys, HEADER_LEN, IV_LEN, MAGIC, TAG_LEN, isEncryptedBackupHeader } from './backup-crypto.ts'

const MiB = 1024 * 1024
export const maxSqlBytes = 8192 * MiB
export const maxArchiveBytes = maxSqlBytes + 64 * MiB
const reserve = 512 * MiB

export async function checkSpace(dir: string, required = 0) {
  const { bavail, bsize } = await statfs(dir)
  if (bavail * bsize < reserve + required) throw Error('مساحة القرص المتاحة غير كافية لفحص النسخة.')
}

// Linux keeps the inode only while the descriptor is open, including on SIGKILL.
// No named unencrypted SQL file is left behind if the web process exits mid-write.
export async function withScratchFile<T>(dir: string, use: (fd: FileHandle) => Promise<T>): Promise<T> {
  const name = join(dir, '.hr-temp-' + randomUUID())
  const fd = await open(name, 'wx+', 0o600)
  try {
    await unlink(name)
    return await use(fd)
  } finally {
    await fd.close()
  }
}

export function bounded(dir: string, limit: number) {
  let size = 0, nextCheck = 0
  return new Transform({
    transform(chunk: Buffer, _, cb) {
      size += chunk.length
      if (size > limit) return cb(Error('تجاوزت النسخة الحجم المسموح.'))
      if (size < nextCheck) return cb(null, chunk)
      nextCheck = size + 16 * MiB
      checkSpace(dir, chunk.length).then(() => cb(null, chunk), cb)
    },
  })
}

async function put(fd: FileHandle, chunk: Buffer, position: number) {
  let written = 0
  while (written < chunk.length) {
    const step = await fd.write(chunk, written, chunk.length - written, position + written)
    if (!step.bytesWritten) throw Error('تعذّرت كتابة الملف.')
    written += step.bytesWritten
  }
}

// Explicit offsets allow multiple attempts with rotation keys on one descriptor.
export function sink(fd: FileHandle, start = 0) {
  let at = start
  return new Writable({
    write(chunk: Buffer, _, cb) {
      put(fd, chunk, at).then(() => { at += chunk.length; cb() }, cb)
    },
  })
}

async function sqlDigest(dir: string, source: Readable, filters: Transform[], sql?: FileHandle) {
  const sha = createHash('sha256')
  let verifiedBytes = 0
  const meter = new Transform({
    transform(chunk: Buffer, _, cb) {
      sha.update(chunk)
      verifiedBytes += chunk.length
      cb(null, chunk)
    },
  })
  await pipeline([source, ...filters, bounded(dir, maxSqlBytes), meter,
    sql ? sink(sql) : new Writable({ write(_chunk, _enc, cb) { cb() } })])
  if (!verifiedBytes) throw Error('ملف النسخة فارغ.')
  return { verifiedBytes, sha256: sha.digest('hex') }
}

export async function readBackup(dir: string, file: FileHandle, type: string, sql?: FileHandle) {
  const stat = await file.stat()
  if (!stat.isFile() || !stat.size || stat.size > maxArchiveBytes) throw Error('حجم النسخة غير صالح.')
  const header = Buffer.alloc(HEADER_LEN)
  const { bytesRead } = await file.read(header, 0, header.length, 0)
  // pipeline destroys its input on a failed candidate. Keep the shared fd open for the next key.
  const stream = (start = 0) => Readable.from((async function* () {
    for (let offset = start; offset < stat.size;) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, stat.size - offset))
      const n = await file.read(chunk, 0, chunk.length, offset)
      if (!n.bytesRead) throw Error('ملف غير مكتمل.')
      offset += n.bytesRead
      yield chunk.subarray(0, n.bytesRead)
    }
  })(), { objectMode: false })
  if (!isEncryptedBackupHeader(header.subarray(0, bytesRead))) {
    if (type.endsWith('.enc')) throw Error('ترويسة النسخة المشفرة غير صالحة.')
    const gzip = type.endsWith('.gz') || header.readUInt16LE(0) === 0x8b1f
    return { encrypted: false, ...await sqlDigest(dir, stream(), gzip ? [createGunzip()] : [], sql) }
  }

  const tagStart = MAGIC.length + IV_LEN
  const expected = header.subarray(tagStart + TAG_LEN)
  for (const key of getCandidateDecryptionKeys()) {
    const cipher = createDecipheriv('aes-256-gcm', key, header.subarray(MAGIC.length, tagStart))
    cipher.setAAD(Buffer.concat([MAGIC, expected]))
    cipher.setAuthTag(header.subarray(tagStart, tagStart + TAG_LEN))
    if (sql) await sql.truncate(0)
    // Nothing consumes the isolated descriptor until the GCM tag AND plaintext hash match.
    try {
      const digest = await sqlDigest(dir, stream(HEADER_LEN), [cipher, createGunzip()], sql)
      if (digest.sha256 === expected.toString('hex')) return { encrypted: true, ...digest }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOSPC') throw err
    }
  }
  throw Error('تعذّر التحقق من سلامة النسخة المشفرة ومفتاحها.')
}

export async function openArchive(path: string) {
  return open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
}

/** HRBK1 requires the final plaintext digest as AAD. Keep both passes streaming. */
export async function writeBackup(dir: string, input: Readable, out: FileHandle, encrypted: boolean) {
  if (!encrypted) return sqlDigest(dir, input, [], out)
  const key = deriveBackupKey()
  return withScratchFile(dir, async sql => {
    const digest = await sqlDigest(dir, input, [], sql)
    const sha = Buffer.from(digest.sha256, 'hex')
    const iv = randomBytes(IV_LEN)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.concat([MAGIC, sha]))
    await pipeline(sql.createReadStream({ start: 0, autoClose: false }), createGzip({ level: 6 }),
      cipher, bounded(dir, maxArchiveBytes - HEADER_LEN), sink(out, HEADER_LEN))
    await put(out, Buffer.concat([MAGIC, iv, cipher.getAuthTag(), sha]), 0)
    await out.sync()
    const check = await readBackup(dir, out, '.enc')
    if (check.sha256 !== digest.sha256) throw Error('تعذّر إثبات سلامة النسخة بعد تشفيرها.')
    return digest
  })
}
