import { readdirSync, statfsSync } from 'node:fs'

// Preliminary floor only. The privileged worker independently measures the
// release, mutable files and database before stopping any writers.
export function updateStorage(appParent = '/var/www', state = '/var/lib/hadramout-update') {
  try {
    const mib = (dir: string) => {
      const stat = statfsSync(dir, {bigint:true})
      return Number(stat.bavail * stat.bsize / 1048576n)
    }
    const retained = readdirSync(appParent,{withFileTypes:true}).filter(d =>
      d.isDirectory() && /^\.hadramout-previous-[a-f0-9]{40}-\d+$/.test(d.name)).length
    const appMiB = mib(appParent)
    const backupMiB = mib(state)
    return { appMiB, backupMiB, retained, enough: Math.min(appMiB,backupMiB) >= 4096 }
  } catch {
    return null
  }
}
