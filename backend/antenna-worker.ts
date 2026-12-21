// Independent collector supervised by the scheduler or by an external process manager.
import { setTimeout as wait } from 'node:timers/promises'
import { prisma } from './src/server/db/client'
import { enabled } from './src/server/antennas/policy'
import { pollWindow, startGap } from './src/server/antennas/poll-window'
import { prune, retentionQueue } from './src/server/antennas/retention'
import { tick } from './src/server/antennas/worker'
import { dispatchCycle, receive } from './src/server/antennas/notify'

async function run() {
  if (!enabled()) return
  const gap = startGap(process.env.ANTENNA_START_GAP_MS)
  const socket = process.env.ANTENNA_SYSLOG_BIND ? receive(prisma, process.env.ANTENNA_SYSLOG_BIND) : null
  let end = false,
    heartbeat = 0
  const cleanup = retentionQueue(() => prune(prisma))
  // A scheduler crash must not leave a second collector after PM2 restarts it.
  if (process.send) {
    if (!process.connected) end = true
    process.once('disconnect', () => { end = true })
  }
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.once(sig, () => {
      end = true
    })
  const window = gap ? pollWindow(gap, () => end) : undefined
  let notifying: Promise<void> | undefined
  let empty = 0, enrolled = false
  while (!end) {
    try {
      if (Date.now() > heartbeat) {
        // No polling queue, notification queries or credential use on a new installation.
        if (!enrolled || empty >= 3)
          enrolled = !!(await prisma.antennaNode.findFirst({ select: { id: true } }))
        const key = 'antennas.heartbeat',
          value = new Date().toISOString()
        await prisma.appFlag.upsert({ where: { key }, create: { key, value }, update: { value } })
        heartbeat = Date.now() + 10000
        // A slow push endpoint must not hold the collection loop or stack jobs.
        if (enrolled) notifying ??= dispatchCycle(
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
      if (!enrolled) { await wait(1000); continue }
      cleanup.start()
      const requested = Number(process.env.ANTENNA_CONCURRENCY)
      const limit = Number.isInteger(requested) && requested > 0 ? Math.min(8, requested) : 4
      const work = await tick(prisma, limit, undefined, window)
      // Drain a full backlog without an extra sleep per batch. A partial
      // batch retains a short pause and an idle worker backs off.
      if (end) break
      empty = work ? 0 : Math.min(3, empty + 1)
      if (work < limit) await wait(work ? 50 : Math.min(2000, 250 * 2 ** empty))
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
  .finally(async () => {
    await prisma.$disconnect()
    if (process.connected) process.disconnect()
  })
