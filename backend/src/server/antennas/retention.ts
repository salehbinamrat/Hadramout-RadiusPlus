import type { Db } from './store.ts'

// Bound each autocommit. Split the queue by kind so the existing
// (kind, resolved, at) index can skip audit records and open incidents.
const limit = 500
const day = 86_400_000
export async function prune(db: Db, now = Date.now()) {
  const before = (days: number) => ({ lt: new Date(now - days * day) })
  const samples = await db.antennaSample.deleteMany({ where: { at: before(2) }, limit })
  const hours = await db.antennaHour.deleteMany({ where: { at: before(120) }, limit })
  // A newly recovered incident may have opened months ago. Its delivery
  // history is still needed to select recipients for the recovery.
  const expired = before(180)
  const alerts = await db.antennaEvent.deleteMany({
    where: { kind: 'ALERT', resolved: expired, at: expired, activeKey: null },
    limit,
  })
  let more = [samples, hours, alerts].some(({ count }) => count === limit)
  for (const kind of ['RECOVERY', 'SYSLOG', 'CHANGE']) {
    const { count } = await db.antennaEvent.deleteMany({
      where: { kind, resolved: null, at: expired, activeKey: null },
      limit,
    })
    if (count === limit) more = true
  }
  return more
}

// Independent from heartbeat, collection and push. A failed sweep must not
// starve the collector, and a slow sweep must not start another copy.
export function retentionQueue(
  sweep: () => Promise<boolean>,
  now = () => performance.now(),
  warn = () => console.warn('[antennas] retention deferred'),
) {
  let due = 0
  let running: Promise<void> | undefined
  return {
    start() {
      if (running || now() < due) return
      running = Promise.resolve()
        .then(sweep)
        .then(
          (more) => {
            due = now() + (more ? 5000 : 60000)
          },
          () => {
            due = now() + 60000
            warn()
          },
        )
        .finally(() => {
          running = undefined
        })
    },
    async drain() {
      await running
    },
  }
}
