import 'server-only'
import { prisma } from '@/server/db/client'
import { batchListPppActive, listPppActive } from '@/server/services/mikrotik/ppp-secret.service'
import { subscriberRouterEvidence, type SubscriberRouter } from './access-policy'

export type OnlineCheckUser = { username: string; router: SubscriberRouter | null }

// A page of filtered subscribers can span many accounting reads. Only reuse
// router replies inside the same authorized request and for the same target.
export type SessionLookup = {
  replies: Map<string, Promise<Set<string> | null>>;
  unknown: Set<string>;
}

export function sessionLookup(): SessionLookup {
  return { replies: new Map(), unknown: new Set() }
}

function readOnce(state: SessionLookup, id: string, target?: { host: string; authMode: string }) {
  const key = JSON.stringify([id, target?.host, target?.authMode])
  let answer = state.replies.get(key)
  if (!answer) {
    answer = listPppActive(id, target).catch(() => null)
    state.replies.set(key, answer)
  }
  return answer
}

/** Input is already restricted to visible, non-stopped subscribers. Only the
 * global operator can use cross-network accounting or search the whole fleet. */
export async function resolveOnlineUsernames(users: OnlineCheckUser[], isGlobal: boolean, state?: SessionLookup): Promise<Set<string>> {
  state?.unknown.clear()
  if (!users.length) return new Set()
  if (isGlobal) return resolveGlobalOnline(users, state)
  const online = new Set<string>()
  const routers = users.flatMap(user => user.router ? [user.router] : [])
  const evidence = await subscriberRouterEvidence(prisma, routers)
  const byName = new Map<string, string[]>()
  const addresses = new Set<string>()
  for (const user of users) {
    const allowed = user.router && evidence.get(user.router.id)?.addresses
    if (!allowed?.length) continue
    byName.set(user.username, allowed)
    for (const address of allowed) addresses.add(address)
  }
  if (byName.size) {
    const sessions = await prisma.radacct.findMany({
      where: { username: { in: [...byName.keys()] }, nasipaddress: { in: [...addresses] }, acctstoptime: null },
      select: { username: true, nasipaddress: true },
    })
    // Two independent IN clauses alone also match the crossed pairs.
    for (const row of sessions) {
      if (byName.get(row.username)?.includes(row.nasipaddress)) online.add(row.username)
    }
  }
  const pending = new Map<string, { host: string; authMode: string; names: string[] }>()
  for (const { username, router } of users) {
    if (online.has(username)) continue
    const host = router && evidence.get(router.id)?.liveHost
    if (!router || !host) {
      state?.unknown.add(username)
      continue
    }
    let poll = pending.get(router.id)
    if (!poll) {
      poll = { host, authMode: router.authMode, names: [] }
      pending.set(router.id, poll)
    }
    poll.names.push(username)
  }
  // A timeout on one router must not discard another router's valid results.
  const work = [...pending]
  for (let i = 0; i < work.length; i += 8) {
    await Promise.all(work.slice(i,i+8).map(async ([id, poll]) => {
      const names = state ? await readOnce(state,id,{host:poll.host,authMode:poll.authMode})
        : await listPppActive(id, poll).catch(() => null)
      for (const name of poll.names) {
        if (names?.has(name)) online.add(name)
        else if (!names) state?.unknown.add(name)
      }
    }))
  }
  return online
}

async function resolveGlobalOnline(users: OnlineCheckUser[], state?: SessionLookup): Promise<Set<string>> {
  const wanted = new Set(users.map((u) => u.username))
  const open = await prisma.radacct.findMany({
    where: { username: { in: [...wanted] }, acctstoptime: null },
    select: { username: true },
  })
  const online = new Set(open.map((s) => s.username))

  const routerIds = new Set<string>()
  let unassignedOffline = false
  for (const u of users) {
    if (online.has(u.username)) continue
    if (u.router?.id) routerIds.add(u.router.id)
    else unassignedOffline = true
  }

  if (unassignedOffline) {
    const active = await prisma.router.findMany({ where: { isActive: true }, select: { id: true } })
    for (const r of active) routerIds.add(r.id)
  }

  if (state) {
    const ids = [...routerIds]
    const failed = new Set<string>()
    for (let i = 0; i < ids.length; i += 8) {
      await Promise.all(ids.slice(i,i+8).map(async id => {
        const names = await readOnce(state,id)
        if (!names) { failed.add(id); return }
        for (const name of names) if (wanted.has(name)) online.add(name)
      }))
    }
    for (const {username,router} of users) {
      if (!online.has(username) && (router ? failed.has(router.id) : !ids.length || failed.size > 0)) {
        state.unknown.add(username)
      }
    }
  } else if (routerIds.size > 0) {
    const live = await batchListPppActive([...routerIds])
    for (const name of live) {
      if (wanted.has(name)) online.add(name)
    }
  }

  return online
}
