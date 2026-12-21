import type { FileHandle } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { bounded, maxArchiveBytes, sink } from '../crypto/backup-stream.ts'

import busboy from 'next/dist/compiled/busboy/index.js'

export class InvalidArchive extends Error {}

export async function saveBackupUpload(request: Request, dir: string, out: FileHandle) {
  const maxBody = maxArchiveBytes + 65536
  const contentType = request.headers.get('content-type') ?? ''
  if (!request.body || !/^multipart\/form-data;/i.test(contentType) ||
      Number(request.headers.get('content-length')) > maxBody) throw new InvalidArchive()
  const bytes = bounded(dir, maxBody)
  const parser = busboy({
    headers: { 'content-type': contentType },
    limits: { files: 1, fields: 0, parts: 2, fileSize: maxArchiveBytes + 1 },
  })
  let suffix = ''
  let invalid = false
  let saving: Promise<void> | undefined
  for (const event of ['filesLimit', 'fieldsLimit', 'partsLimit']) {
    parser.on(event, () => { invalid = true })
  }
  parser.on('file', (field: string, file: Readable, info: { filename: string }) => {
    const name = info.filename?.toLowerCase() ?? ''
    // The legacy endpoint consumes 'file' and writes to the live database.
    // Use a different field so mixed client/server releases fail closed in both directions.
    if (field !== 'preview' || saving || !/\.(sql|gz|enc)$/.test(name)) {
      invalid = true
      file.resume()
      return
    }
    suffix = name.slice(name.lastIndexOf('.'))
    file.on('limit', () => { invalid = true })
    saving = pipeline(file, bounded(dir, maxArchiveBytes), sink(out)).catch(() => {
      invalid = true
      parser.destroy(new InvalidArchive())
    })
  })
  try {
    await pipeline(Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]), bytes, parser)
  } catch {
    invalid = true
  } finally {
    await saving
  }
  if (!suffix || invalid || !(await out.stat()).size) throw new InvalidArchive()
  return suffix
}
