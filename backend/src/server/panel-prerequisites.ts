import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, lstat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { REQUEST_COMMAND } from './update-readiness.ts'
import { updateStorage } from './update-storage.ts'

// Listing a single sudo rule does not run the helper or start a transaction.
export async function requestPermission() {
  try {
    const file = await lstat(REQUEST_COMMAND)
    if (!file.isFile() || file.uid !== 0 || (file.mode & 0o022) !== 0) return false
    await access(REQUEST_COMMAND, constants.X_OK)
    if (process.getuid?.() !== 0) {
      await promisify(execFile)('/usr/bin/sudo', ['-n', '-l', '--', REQUEST_COMMAND], {
        timeout: 3000, maxBuffer: 8192, env: { NODE_ENV: process.env.NODE_ENV, PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      })
    }
    return true
  } catch { return false }
}

type HostChecks = {
  source: boolean; build: boolean; supervisor: boolean; publisher: boolean; recovery: boolean; space: boolean
}

export function panelPrerequisites(host: HostChecks, storage: ReturnType<typeof updateStorage>,
  request: boolean, accounting: boolean, sameOrigin: boolean) {
  const checks = {
    ...host, request, accounting, sameOrigin,
    measurement: storage?.requiredMiB != null,
    space: storage?.enough === true,
  }
  return { storage, checks, ready: Object.values(checks).every(value => value === true) }
}
