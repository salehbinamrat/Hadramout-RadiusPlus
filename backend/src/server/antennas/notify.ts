import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { json, type Db } from './store.ts'
import { buildOperatorScope, canAccessRouter } from '../auth/tenant-scope.ts'
import { storedConfig as config } from './policy.ts'
import { maintaining } from './worker.ts'
import dgram from 'node:dgram'
import { isIPv4 } from 'node:net'

export function syslogCode(line: string) {
  if (/\beth0\b.{0,25}\blink (?:is )?down/i.test(line)) return 'ETH_LINK_DOWN'
  if (/\beth0\b.{0,25}\blink (?:is )?up/i.test(line)) return 'ETH_LINK_UP'
  if (/\b(?:disassociated|deauthenticated)\b/i.test(line)) return 'RADIO_DISCONNECT'
  if (/\bkernel panic\b/i.test(line)) return 'KERNEL'
  return null
}
// Syslog is untrusted advisory evidence only. Never execute it or record raw text.
export function receive(db: Db, address: string) {
  if (!isIPv4(address) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))
    throw Error('SYSLOG_BIND')
  const server = dgram.createSocket('udp4')
  let busy = false
  server.on('message', async (data, remote) => {
    if (busy || data.length > 2048) return
    const code = syslogCode(data.toString())
    if (!code) return
    busy = true
    try {
      const nodes = await db.antennaNode.findMany({
        where: { address: remote.address, mac: { not: null }, state: { not: 'ARCHIVED' } },
        select: { id: true },
        take: 2,
      })
      if (nodes.length !== 1) return
      const nodeId = nodes[0].id
      const recent = await db.antennaEvent.findFirst({
        where: { nodeId, kind: 'SYSLOG', code, at: { gte: new Date(Date.now() - 60000) } },
        select: { id: true },
      })
      if (!recent)
        await db.antennaEvent.create({ data: { nodeId, kind: 'SYSLOG', code, notified: new Date() } })
    } catch {
      console.warn('[antennas] syslog deferred')
    } finally {
      setTimeout(() => {
        busy = false
      }, 100)
    }
  })
  server.on('error', () => console.warn('[antennas] syslog unavailable'))
  server.bind(5514, address)
  return server
}

type Sender = (
  id: string,
  payload: { title: string; body: string; tag: string; url: string },
) => Promise<{ sent: number }>
// One durable delivery state per event, in the transactionally created event
// itself. Only the push provider's acceptance goes in sent. The marker is a
// compare-and-swap lease, so a crashed worker cannot strand the notification.
type Delivery = {
  due: number
  lease?: string
  sent?: string[]
  attempts?: number
  parent?: string
  muted?: boolean
  skipped?: boolean
}
function delivery(value: unknown): Delivery {
  return (value ?? { due: 0 }) as Delivery
}
export async function dispatch(
  db: Db,
  permitted: (id: string) => Promise<boolean>,
  push: Sender,
  now = new Date(),
) {
  const receivers = JSON.parse(process.env.ANTENNA_RECIPIENTS || '[]') as Array<{
    network: string
    site?: string
    admin: string
  }>
  if (!Array.isArray(receivers) || !receivers.length) return
  // The first page determines which incidents to process. Continue across
  // ties and page boundaries within the same ten-second aggregation window.
  // Unrelated incidents remain unclaimed until a subsequent dispatch.
  const cutoff = +now - 10000
  const page = (until: number, after?: { at: Date; id: string }) => db.antennaEvent.findMany({
    where: {
      kind: { in: ['ALERT', 'RECOVERY', 'CHANGE'] },
      resolved: null,
      notified: null,
      at: { lte: new Date(until) },
      OR: [{ context: { equals: Prisma.DbNull } }, { context: { path: '$.due', lte: +now } }],
      ...(after && { AND: [{ OR: [
        { at: { gt: after.at } }, { at: after.at, id: { gt: after.id } },
      ] }] }),
    },
    take: 100,
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
    // Keep the encrypted vault, station list and telemetry out of the push queue.
    select: {
      id: true, nodeId: true, at: true, kind: true, code: true, context: true,
      node: {
        select: {
          routerId: true, areaId: true, config: true, state: true,
          name: true, maintenanceFrom: true, maintenanceTo: true,
        },
      },
    },
  })
  // Only mature incidents may start a group. Younger members in the
  // same window must join now or a staggered outage splits on the next tick.
  let queue = await page(+now)
  if (!queue.length || +queue[0].at > cutoff) return
  const groups = new Map<string, typeof queue>()
  const until = Math.min(+now, +queue[queue.length - 1].at + 10000)
  let firstPage = true
  while (queue.length) {
    for (const e of queue) {
      const c = config.parse(e.node.config)
      const key = JSON.stringify([e.node.routerId, e.node.areaId, c.site, c.tower,
        c.sector || e.nodeId, e.kind, e.code])
      const group = groups.get(key)
      if (group) {
        if (+e.at - +group[0].at <= 10000) group.push(e)
      } else if (firstPage && +e.at <= cutoff) groups.set(key, [e])
    }
    if (queue.length < 100) break
    firstPage = false
    queue = await page(until, queue[queue.length - 1])
  }
  for (const group of groups.values()) {
    const first = group[0],
      n = first.node,
      c = config.parse(n.config)
    const users = [
      ...new Set(
        receivers
          .filter((r) => r.network === n.routerId && (!r.site || r.site === c.site))
          .map((r) => r.admin),
      ),
    ]
    const eligible: string[] = []
    for (const id of users) {
      const user = await db.adminUser.findUnique({
        where: { id },
        select: {
          id: true,
          username: true,
          role: true,
          isActive: true,
          areaId: true,
          collectorRouterIds: true,
        },
      })
      if (!user?.isActive) continue
      const scope = buildOperatorScope(user)
      if (
        canAccessRouter(scope, n.routerId) &&
        (!scope.allowedAreaId || scope.allowedAreaId === n.areaId) &&
        (await permitted(id))
      )
        eligible.push(id)
    }
    type Job = { event: typeof first; state: Delivery; pending: Set<string> }
    const jobs: Job[] = []
    for (const event of group) {
      const d = delivery(event.context)
      if (d.due > +now || d.skipped) continue
      const settings = config.parse(event.node.config)
      let recipients = eligible
      const mute = maintaining(event.node, now) || !settings.alerts
      if (event.kind === 'RECOVERY') {
        const parent = d.parent
          ? await db.antennaEvent.findFirst({
              where: { id: d.parent, nodeId: event.nodeId, kind: 'ALERT', code: event.code },
              select: { context: true },
            })
          : null
        const previous = delivery(parent?.context)
        if (previous.lease && previous.due > +now) continue
        recipients = eligible.filter((id) => previous.sent?.includes(id))
      }
      const skip =
        event.node.state === 'ARCHIVED' || d.muted || (event.kind !== 'ALERT' && (mute || !recipients.length))
      const pending = new Set(recipients.filter((id) => !d.sent?.includes(id)))
      const state: Delivery = { ...d, due: +now + 120000, lease: randomUUID() }
      if (skip || mute || !recipients.length) {
        delete state.lease
        state.skipped = !!skip
        state.due = skip ? Number.MAX_SAFE_INTEGER : +now + (mute ? 10000 : 60000)
      }
      const claim = await db.antennaEvent.updateMany({
        where: {
          id: event.id,
          notified: null,
          resolved: null,
          context: { equals: event.context == null ? Prisma.DbNull : json(event.context) },
        },
        data: { context: json(state) },
      })
      if (!claim.count && event === first) break
      if (claim.count && state.lease) jobs.push({ event, state, pending })
    }
    const save = async (job: Job, next: Delivery, done = false) => {
      const changed = await db.antennaEvent.updateMany({
        where: { id: job.event.id, notified: null, context: { path: '$.lease', equals: job.state.lease! } },
        data: { context: json(next), ...(done ? { notified: now } : {}) },
      })
      if (!changed.count) throw Error('DELIVERY_LEASE')
      job.state = next
    }
    for (const id of eligible) {
      const batch = jobs.filter((j) => j.pending.has(id))
      if (!batch.length) continue
      const head = batch[0].event
      const result = await push(id, {
        title: head.kind === 'RECOVERY' ? 'تعافي الأنتينات' : 'تنبيه الأنتينات',
        body: [c.site, c.sector || head.node.name, head.code, batch.length + ' جهاز'].join(' · '),
        url: '/admin/antennas?tab=alerts',
        tag: 'antenna-' + head.id,
      }).catch(() => ({ sent: 0 }))
      if (result.sent > 0) {
        for (const job of batch) {
          job.pending.delete(id)
          const next = { ...job.state, sent: [...(job.state.sent ?? []), id] }
          if (!job.pending.size) delete next.lease
          await save(job, next, !job.pending.size)
        }
      }
    }
    for (const job of jobs) {
      if (!job.state.lease) continue
      const next = { ...job.state }
      delete next.lease
      if (!job.pending.size) {
        await save(job, next, true)
        continue
      }
      next.attempts = (next.attempts ?? 0) + 1
      next.due = +now + Math.min(900000, 10000 * 2 ** Math.min(7, next.attempts - 1))
      await save(job, next)
      if (next.attempts === 1)
        await db.antennaEvent.create({
          data: {
            nodeId: job.event.nodeId,
            kind: 'AUDIT',
            code: 'PUSH_UNDELIVERED',
            actor: 'worker',
            context: { event: job.event.id },
          },
        })
    }
  }
}

// Serialize group discovery across worker processes. Per-event leases still
// guard retries after worker restarts. Do not hold SQL locks during Web Push.
export async function dispatchCycle(db: Db, permitted: Parameters<typeof dispatch>[1], push: Sender) {
  const key = 'antennas.delivery'
  const now = Date.now()
  const value = String(now + 120000) + ':' + randomUUID()
  await db.appFlag.createMany({ data: [{ key, value: '0' }], skipDuplicates: true })
  const acquired = await db.appFlag.updateMany({
    where: { key, value: { lt: String(now) } }, data: { value },
  })
  if (!acquired.count) return
  try {
    await dispatch(db, permitted, push)
  } finally {
    await db.appFlag.updateMany({ where: { key, value }, data: { value: '0' } })
  }
}
