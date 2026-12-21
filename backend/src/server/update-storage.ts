import { execFile } from 'node:child_process'
import { readdirSync, statfsSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { promisify } from 'node:util'

const floorMiB = 4096

// Mirror frontend/vps-install/safe-update/worker.sh. Round up to avoid
// promising space that may not be available on either mount.
export function requiredUpdateMiB(appKiB: number, dataKiB: number, databaseKiB: number) {
  const total = appKiB * 2 + dataKiB * 3 + databaseKiB * 5 + floorMiB * 1024
  if (![appKiB, dataKiB, databaseKiB, total].every((n) => Number.isSafeInteger(n) && n >= 0) || !appKiB)
    throw Error('Invalid update size')
  return Math.ceil(total / 1024)
}

async function sizeKiB(path: string, optional = false) {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (optional && error.code === 'ENOENT') return null
    throw error
  })
  if (!stat) return 0
  if (!stat.isDirectory()) throw Error('Invalid update directory')
  const { stdout } = await promisify(execFile)('/usr/bin/du', ['-sk', '--', path], {
    timeout: 6000,
    maxBuffer: 4096,
    env: { NODE_ENV: process.env.NODE_ENV, PATH: '/usr/bin:/bin', LC_ALL: 'C' },
  })
  const match = /^(\d+)\t/.exec(stdout)
  if (!match) throw Error('Unknown update size')
  return Number(match[1])
}

// No user-supplied paths or shell. Only aggregate sizes are returned. The
// privileged worker always repeats the authoritative check before stopping writers.
export async function measureUpdateMiB(database: () => Promise<number>) {
  const [app, data, db] = await Promise.all([
    sizeKiB('/var/www/salfanet-radius'),
    sizeKiB('/var/data/salfanet', true),
    database(),
  ])
  return requiredUpdateMiB(app, data, db)
}

// Only an estimate is shared. Free bytes are read independently on every check.
// An explicit confirmation never relies on a UI measurement.
export function cacheUpdateEstimate(measure: () => Promise<number>) {
  let shown: Promise<number | null> | undefined
  let expires = 0
  return (fresh = false) => {
    if (fresh) {
      shown = undefined
      return measure().catch(() => null)
    }
    if (!shown || Date.now() >= expires) {
      expires = Date.now() + 60000
      shown = measure().catch(() => null)
    }
    return shown
  }
}

export function updateStorage(
  appParent = '/var/www',
  state = '/var/lib/hadramout-update',
  requiredMiB: number | null = null,
) {
  try {
    if (requiredMiB !== null && (!Number.isSafeInteger(requiredMiB) || requiredMiB < floorMiB)) return null
    const mib = (dir: string) => {
      const stat = statfsSync(dir, { bigint: true })
      return Number((stat.bavail * stat.bsize) / 1048576n)
    }
    const retained = readdirSync(appParent, { withFileTypes: true }).filter(
      (d) => d.isDirectory() && /^\.hadramout-previous-[a-f0-9]{40}-\d+$/.test(d.name),
    ).length
    const appMiB = mib(appParent)
    const backupMiB = mib(state)
    return {
      appMiB,
      backupMiB,
      retained,
      requiredMiB,
      enough: Math.min(appMiB, backupMiB) >= (requiredMiB ?? floorMiB),
    }
  } catch {
    return null
  }
}
