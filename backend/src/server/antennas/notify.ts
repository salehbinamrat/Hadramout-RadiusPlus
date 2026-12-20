import type { Db } from './store.ts'
import { buildOperatorScope, canAccessRouter } from '../auth/tenant-scope.ts'
import { config } from './policy.ts'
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
export async function dispatch(db: Db, permitted: (id: string) => Promise<boolean>, push: Sender) {
  const now = new Date()
  const queue = await db.antennaEvent.findMany({
    where: {
      kind: { in: ['ALERT', 'RECOVERY', 'CHANGE'] },
      notified: null,
      at: { lte: new Date(+now - 10000) },
    },
    take: 100,
    orderBy: { at: 'asc' },
    include: { node: true },
  })
  const groups = new Map<string, typeof queue>()
  for (const e of queue) {
    const c = config.parse(e.node.config)
    const key = JSON.stringify([
      e.node.routerId,
      e.node.areaId,
      c.site,
      c.tower,
      c.sector || e.nodeId,
      e.kind,
      e.code,
    ])
    const g = groups.get(key) ?? []
    g.push(e)
    groups.set(key, g)
  }
  for (const group of groups.values()) {
    const ids: string[] = []
    for (const e of group) {
      const update = await db.antennaEvent.updateMany({
        where: { id: e.id, notified: null },
        data: { notified: now },
      })
      if (
        update.count &&
        !maintaining(e.node, now) &&
        e.node.state !== 'ARCHIVED' &&
        config.parse(e.node.config).alerts
      )
        ids.push(e.id)
    }
    if (!ids.length) continue
    const first = group[0],
      n = first.node,
      c = config.parse(n.config)
    const payload = {
      title: first.kind === 'RECOVERY' ? 'تعافي الأنتينات' : 'تنبيه الأنتينات',
      body: [c.site, c.sector || n.name, first.code, ids.length + ' جهاز'].join(' · '),
      url: '/admin/antennas?tab=alerts',
      tag: 'antenna-' + first.id,
    }
    const receivers = JSON.parse(process.env.ANTENNA_RECIPIENTS || '[]') as Array<{
      network: string
      site?: string
      admin: string
    }>
    const users = new Set(
      receivers.filter((r) => r.network === n.routerId && (!r.site || r.site === c.site)).map((r) => r.admin),
    )
    for (const id of [...users].slice(0, 20)) {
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
        !canAccessRouter(scope, n.routerId) ||
        (scope.allowedAreaId && scope.allowedAreaId !== n.areaId) ||
        !(await permitted(id))
      )
        continue
      const result = await push(id, payload).catch(() => ({ sent: 0 }))
      if (!result.sent)
        await db.antennaEvent.create({
          data: {
            nodeId: n.id,
            kind: 'AUDIT',
            code: 'PUSH_UNDELIVERED',
            actor: 'worker',
            context: { event: first.id },
          },
        })
    }
  }
}
