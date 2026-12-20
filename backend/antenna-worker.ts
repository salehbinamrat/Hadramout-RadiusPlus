// Explicit lab process. No import or auto-start in billing, RADIUS or the web server.
import { setTimeout as wait } from 'node:timers/promises'
import { prisma } from './src/server/db/client'
import { getUserPermissions } from './src/server/auth/permissions'
import { sendWebPushToAdmin } from './src/server/services/push-notification.service'
import { enabled } from './src/server/antennas/policy'
import { tick, prune } from './src/server/antennas/worker'
import { dispatch, receive } from './src/server/antennas/notify'

async function run() {
  if (!enabled() || !process.env.ANTENNA_MANAGEMENT_NETWORKS) throw Error('DISABLED')
  const socket = process.env.ANTENNA_SYSLOG_BIND ? receive(prisma, process.env.ANTENNA_SYSLOG_BIND) : null
  let end = false,
    heartbeat = 0,
    clean = 0
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.once(sig, () => {
      end = true
    })
  while (!end) {
    try {
      if (Date.now() > heartbeat) {
        const key = 'antennas.heartbeat',
          value = new Date().toISOString()
        await prisma.appFlag.upsert({ where: { key }, create: { key, value }, update: { value } })
        heartbeat = Date.now() + 10000
        await dispatch(
          prisma,
          async (id) => (await getUserPermissions(id)).includes('antennas.view'),
          sendWebPushToAdmin,
        )
      }
      if (Date.now() > clean) {
        await prune(prisma)
        clean = Date.now() + 60000
      }
      const work = await tick(prisma, Number(process.env.ANTENNA_CONCURRENCY) || 4)
      await wait(work ? 50 : 500)
    } catch {
      console.warn('[antennas] work deferred')
      await wait(5000)
    }
  }
  socket?.close()
}
run()
  .catch(() => {
    console.error('[antennas] disabled or configuration unavailable')
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
