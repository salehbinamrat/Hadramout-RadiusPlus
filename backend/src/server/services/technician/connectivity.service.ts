import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/server/db/client'
import { displaySessions } from '@/server/services/mikrotik/display-sampler'
import { radiusTargets } from '@/server/services/radius/target'
import { parseUptime, type MikrotikActiveSession } from '@/server/services/mikrotik/active-sessions.service'

/**
 * One definition of "online / offline / unknown / isolated" for the whole
 * technician portal (Online, Offline, Isolir and Monitor pages). It follows
 * the admin's rule (radius/online-status.service + the admin Sessions page):
 *
 *   online  = an open, non-stale radacct row (RADIUS)  OR  a live PPPoE
 *             session on any active router's /ppp/active (Lokal / MikroTik).
 *   offline = registered, active customer that is not online and whose
 *             router answered the check.
 *   unknown = same, but the customer's router could not be queried, so
 *             "offline" would be a guess.
 *   isolated customers are reported as isolated (they are usually online in
 *             the isolir pool); stopped customers are never offline.
 *
 * Previously each page had its own subset of this, so a customer on a
 * local-auth router appeared in neither Online nor Offline.
 */

export type SessionSource = 'radius' | 'mikrotik'

export interface LiveSession {
  username: string
  source: SessionSource
  sessionId: string
  ip: string | null
  mac: string | null
  startTime: string | null
  uptimeSec: number
  rxBytes: number
  txBytes: number
  routerId: string | null
  routerName: string | null
}

export interface ConnectivitySnapshot {
  at: number
  where: Prisma.pppoeUserWhereInput
  routers: Array<{ id: string; name: string }>
  nas: Map<string, { id: string; name: string }>
  sessions: Map<string, LiveSession>
  unreachableRouterIds: string[]
  unreachableRouters: Array<{ id: string; name: string }>
}

export type ConnectionState = 'online' | 'offline' | 'unknown' | 'isolated' | 'stopped'

// Never cache a tenant's account list or assignment. Only physical device
// observations may be shared, keyed by router and protocol by displaySessions.
export async function getConnectivitySnapshot(scope: Prisma.pppoeUserWhereInput, routerId: string): Promise<ConnectivitySnapshot | null> {
  const [customers, directory] = await Promise.all([
    prisma.pppoeUser.findMany({ where: scope, select: { username: true, routerId: true } }),
    // Resolve duplicate addresses against ALL assignments, even in another area.
    prisma.router.findMany({
      select: { id: true, name: true, isActive: true, ipAddress: true, nasname: true, authMode: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
  ])
  const owners = new Map(customers.map(u => [u.username, u.routerId]))
  const permitted = new Set(owners.values())
  const routers = directory.filter(r => r.isActive && permitted.has(r.id)).map(({id,name}) => ({id,name}))
  if (routerId && !routers.some(r => r.id === routerId)) return null
  const where = routerId ? { AND: [scope, { routerId }] } : scope
  const selected = routers.filter(r => !routerId || r.id === routerId)
  const ids = new Set(selected.map(r => r.id))
  const routerByNas = new Map([...radiusTargets(directory)].filter(([, r]) => ids.has(r.id)))
  const sample = await displaySessions([...ids], 'pppoe', 1500)
  const live = new Map<string, MikrotikActiveSession>()
  for (const row of sample.sessions) {
    if (owners.get(row.username) === row.routerId && !live.has(row.username)) live.set(row.username, row)
  }
  const ready = new Set(sample.freshness.observations.filter(o => o.status === 'ready').map(o => o.routerId))
  const unreachable = selected.filter(r => !ready.has(r.id))
  const nowMs = Date.now()
  const sessions = new Map<string, LiveSession>()
  // This GET must not end accounting rows. Read current records in keyset
  // batches, including the 5001st identity even if earlier rows are duplicates.
  let cursor = 0n
  const addresses = [...routerByNas.keys()]
  const last = addresses.length ? await prisma.radacct.findFirst({
    where: { acctstoptime: null, nasipaddress: { in: addresses } }, orderBy: { radacctid: 'desc' }, select: { radacctid: true },
  }) : null
  while (last && cursor < last.radacctid) {
    const rows = await prisma.radacct.findMany({
      where: {
        acctstoptime: null, nasipaddress: { in: addresses }, radacctid: { gt: cursor, lte: last.radacctid },
        OR: [{ acctupdatetime: null }, { acctupdatetime: { gte: new Date(nowMs - 8 * 3600000) } }],
        NOT: [{ acctsessionid: { startsWith: 'mt-sync-' } }, { acctsessionid: { startsWith: 'hs-sync-' } }],
      },
      select: {
        radacctid: true, acctsessionid: true, username: true, framedipaddress: true, callingstationid: true,
        nasipaddress: true, acctstarttime: true, acctinputoctets: true, acctoutputoctets: true,
      },
      orderBy: { radacctid: 'asc' }, take: 1000,
    })
    if (!rows.length) break
    cursor = rows[rows.length - 1].radacctid
    for (const s of rows) {
      const nas = s.nasipaddress ? routerByNas.get(s.nasipaddress) : undefined
      if (!nas || owners.get(s.username) !== nas.id) continue
      const previous = sessions.get(s.username)
      if (previous?.startTime && (!s.acctstarttime || +s.acctstarttime < Date.parse(previous.startTime))) continue
      const mt = live.get(s.username)
      const startMs = s.acctstarttime ? new Date(s.acctstarttime).getTime() : nowMs
      const radiusUptime = Math.max(0, Math.floor((nowMs - startMs) / 1000))
      sessions.set(s.username, {
        username: s.username,
        source: 'radius',
        sessionId: s.acctsessionid ?? '',
        ip: s.framedipaddress || mt?.ipAddress || null,
        mac: s.callingstationid || mt?.macAddress || null,
        startTime: s.acctstarttime ? new Date(s.acctstarttime).toISOString() : null,
        // The router's own uptime/counters are live; radacct only refreshes on interim-update.
        uptimeSec: mt?.uptime ? parseUptime(mt.uptime) : radiusUptime,
        rxBytes: mt ? mt.rxBytes : Number(s.acctinputoctets ?? 0),
        txBytes: mt ? mt.txBytes : Number(s.acctoutputoctets ?? 0),
        routerId: nas?.id ?? mt?.routerId ?? null,
        routerName: nas?.name ?? mt?.routerName ?? null,
      })
    }

  }

  // Sessions only the router knows about (local-auth, or accounting missing).
  for (const [username, mt] of live) {
    if (sessions.has(username)) continue
    sessions.set(username, {
      username,
      source: 'mikrotik',
      sessionId: mt.sessionId ?? '',
      ip: mt.ipAddress,
      mac: mt.macAddress,
      startTime: null,
      uptimeSec: parseUptime(mt.uptime),
      rxBytes: mt.rxBytes,
      txBytes: mt.txBytes,
      routerId: mt.routerId,
      routerName: mt.routerName,
    })
  }

  return {
    at: Date.now(), where, routers, nas: routerByNas,
    sessions,
    unreachableRouterIds: unreachable.map((r) => r.id),
    unreachableRouters: unreachable,
  }
}

export function classifyCustomer(
  user: { username: string; status: string; routerId?: string | null },
  snap: ConnectivitySnapshot,
): ConnectionState {
  if (user.status === 'stopped') return 'stopped'
  if (user.status === 'isolated' || user.status === 'suspended') return 'isolated'
  if (snap.sessions.has(user.username)) return 'online'
  if (user.routerId && snap.unreachableRouterIds.includes(user.routerId)) return 'unknown'
  return 'offline'
}

/**
 * Prisma `where` for active customers that are not online, split into
 * offline vs unknown by whether their router could be queried.
 */
export function offlineWhere(snap: ConnectivitySnapshot, state: 'offline' | 'unknown' | 'all'): Prisma.pppoeUserWhereInput {
  const where: Prisma.pppoeUserWhereInput[] = [
    snap.where,
    { status: 'active' },
    snap.sessions.size ? { username: { notIn: [...snap.sessions.keys()] } } : {},
  ]
  const bad = snap.unreachableRouterIds
  if (state === 'unknown') {
    where.push(bad.length ? { routerId: { in: bad } } : { id: '__none__' })
  } else if (state === 'offline' && bad.length) {
    where.push({ OR: [{ routerId: null }, { routerId: { notIn: bad } }] })
  }
  return { AND: where }
}

/** Customer fields the technician sees (read-only), same as the Pelanggan page. */
export const TECH_CUSTOMER_SELECT = {
  id: true,
  username: true,
  customerId: true,
  name: true,
  phone: true,
  email: true,
  address: true,
  status: true,
  subscriptionType: true,
  expiredAt: true,
  createdAt: true,
  latitude: true,
  longitude: true,
  connectionType: true,
  installDate: true,
  routerId: true,
  profile: { select: { id: true, name: true, price: true, downloadSpeed: true, uploadSpeed: true, groupName: true } },
  area: { select: { id: true, name: true } },
  router: { select: { id: true, name: true } },
} as const

/** 'overdue' | 'unpaid' | 'paid' per customer, same concept as the Pelanggan page. */
export async function loadPaymentStatus(userIds: string[]): Promise<Map<string, 'overdue' | 'unpaid'>> {
  const map = new Map<string, 'overdue' | 'unpaid'>()
  if (!userIds.length) return map
  const open = await prisma.invoice.findMany({
    where: { userId: { in: userIds }, status: { in: ['PENDING', 'OVERDUE'] } },
    select: { userId: true, status: true, dueDate: true },
  })
  const now = new Date()
  for (const inv of open) {
    if (!inv.userId || map.get(inv.userId) === 'overdue') continue
    const overdue = inv.status === 'OVERDUE' || (inv.dueDate !== null && new Date(inv.dueDate) < now)
    map.set(inv.userId, overdue ? 'overdue' : 'unpaid')
  }
  return map
}

/** Latest time each customer was seen online (last closed RADIUS session). */
export async function loadLastOnline(users: { username: string; routerId: string | null }[], snap: ConnectivitySnapshot): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const owners = new Map(users.map(u => [u.username, u.routerId]))
  if (!users.length || !snap.nas.size) return map
  const rows = await prisma.radacct.groupBy({
    by: ['username', 'nasipaddress'],
    where: { username: { in: [...owners.keys()] }, nasipaddress: { in: [...snap.nas.keys()] }, acctstoptime: { not: null } },
    _max: { acctstoptime: true },
  })
  for (const r of rows) {
    if (r._max.acctstoptime && snap.nas.get(r.nasipaddress)?.id === owners.get(r.username)) {
      const date = r._max.acctstoptime.toISOString()
      if ((map.get(r.username) ?? '') < date) map.set(r.username, date)
    }
  }
  return map
}
