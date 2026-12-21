// Existing "lab" installations remain valid. A clean installation needs no build flags.
// Explicit maintenance shutdown and malformed values stop collection.
export function enabled() {
  return ['', 'lab', 'true', '1', 'yes', 'on'].includes(
    (process.env.ANTENNAS_ENABLED ?? '').trim().toLowerCase(),
  )
}

export function alignmentAvailable() {
  const setting = process.env.ANTENNA_FAST ?? process.env.ANTENNA_FAST_LAB ?? ''
  return enabled() && ['', 'true', '1', 'yes', 'on'].includes(setting.trim().toLowerCase())
}
