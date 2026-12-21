// Offline comparison only. Never contacts a device or grants production approval.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { compareSamples } from '../frontend/src/app/admin/antennas/field.ts'
export { compareSamples }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = compareSamples(JSON.parse(readFileSync(process.argv[2], 'utf8')))
    console.log(JSON.stringify(result, null, 2))
    if (!result.thresholdMet) process.exitCode = 1
  } catch {
    console.error('تعذّرت المقارنة. راجع صيغة الملف والتوقيت والاتجاه وعينات الحمل.')
    process.exitCode = 2
  }
}
