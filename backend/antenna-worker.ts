// Explicit lab process. No import or auto-start in billing, RADIUS or the web server.
import { setTimeout as wait } from 'node:timers/promises'
import { prisma } from './src/server/db/client'
import { enabled } from './src/server/antennas/policy'
import { pollWindow, startGap } from './src/server/antennas/poll-window'
import { prune, retentionQueue } from './src/server/antennas/retention'
import { tick } from './src/server/antennas/worker'
import { dispatchCycle, receive } from './src/server/antennas/notify'

async function run() {
  if (!enabled() || !process.env.ANTENNA_MANAGEMENT_NETWORKS) throw Error('DISABLED')
  const gap = startGap(process.env.ANTENNA_START_GAP_MS)
  const socket = process.env.ANTENNA_SYSLOG_BIND ? receive(prisma, process.env.ANTENNA_SYSLOG_BIND) : null
  let end = false,
    heartbeat = 0
  const cleanup = retentionQueue(() => prune(prisma))
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.once(sig, () => {
      end = true
    })
  const window = gap ? pollWindow(gap, () => end) : undefined
  let notifying: Promise<void> | undefined
  while (!end) {
    try {
      if (Date.now() > heartbeat) {
        const key = 'antennas.heartbeat',
          value = new Date().toISOString()
        await prisma.appFlag.upsert({ where: { key }, create: { key, value }, update: { value } })
        heartbeat = Date.now() + 10000
        // A slow push endpoint must not hold the collection loop or stack jobs.
        notifying ??= dispatchCycle(
          prisma,
          async (id) => {
            const { getUserPermissions } = await import('./src/server/auth/permissions')
            return (await getUserPermissions(id)).includes('antennas.view')
          },
          async (id, message) => {
            const { sendWebPushToAdmin } = await import('./src/server/services/push-notification.service')
            return sendWebPushToAdmin(id, message)
          },
        )
          .catch(() => console.warn('[antennas] notification queue unavailable'))
          .finally(() => {
            notifying = undefined
          })
      }
      cleanup.start()
      const requested = Number(process.env.ANTENNA_CONCURRENCY)
      const limit = Number.isInteger(requested) && requested > 0 ? Math.min(8, requested) : 4
      const work = await tick(prisma, limit, undefined, window)
      // Drain a full backlog without an extra sleep per batch. A partial
      // batch retains a short pause and an idle worker backs off.
      if (work < limit) await wait(work ? 50 : 500)
    } catch {
      console.warn('[antennas] work deferred')
      await wait(5000)
    }
  }
  socket?.close()
  await Promise.all([notifying, cleanup.drain()])
}
run()
  .catch(() => {
    console.error('[antennas] disabled or configuration unavailable')
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
