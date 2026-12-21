import { setTimeout as wait } from 'node:timers/promises'

// Bound the lifetime of a group of new starts. Existing I/O retains its own
// timeout. No device is leased or decrypted while waiting for a start slot.
const windowMs = 2000
export const maxBatch = 8
type Clock = { now: () => number; sleep: (ms: number) => Promise<void> }
const monotonic: Clock = { now: () => performance.now(), sleep: wait }

export function startGap(value: string | undefined) {
  if (!value) return 0
  if (!/^(0|[1-9]\d{0,3})$/.test(value) || Number(value) > 1000) throw Error('INVALID_START_GAP')
  return Number(value)
}

export function pollWindow(gap: number, stopped = () => false, clock = monotonic) {
  if (!Number.isInteger(gap) || gap < 0 || gap > 1000) throw Error('INVALID_START_GAP')
  let next = 0
  return async function collect<T>(rows: T[], limit: number, read: (row: T) => Promise<boolean>) {
    const deadline = clock.now() + windowMs
    let cursor = 0,
      completed = 0,
      failed = 0
    const run = async () => {
      while (cursor < rows.length && cursor < maxBatch && !stopped()) {
        // Always recheck after waking. If a timer is late, discard unused
        // capacity rather than releasing several requests at once.
        const now = clock.now()
        if (Math.max(now, next) >= deadline) return
        if (now < next) {
          await clock.sleep(Math.ceil(next - now))
          continue
        }
        next = now + gap
        const row = rows[cursor++]
        try {
          if (await read(row)) completed++
        } catch {
          failed++
          // Let the in-flight work settle, without starting a retry storm.
          return
        }
      }
    }
    const lanes = Math.min(limit, rows.length, maxBatch)
    const results = await Promise.allSettled(Array.from({ length: lanes }, run))
    if (results.some((v) => v.status === 'rejected')) throw Error('POLL_WINDOW')
    return { completed, failed }
  }
}
export type PollWindow = ReturnType<typeof pollWindow>
