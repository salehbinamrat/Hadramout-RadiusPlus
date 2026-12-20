import { decryptSecretSafe } from '@/server/crypto/secret-vault';
import 'server-only'
import { isIPv4 } from 'node:net'
import { RouterOSAPI } from 'node-routeros'
import { prisma } from '@/server/db/client'
import { evaluateLocalHotspotWriteGuard } from '@/lib/mikrotik-voucher-guard'

// ─── Shared helpers ──────────────────────────────────────────────────────────

/**
 * Wrapper for api.write('/.../print', [query]) that handles node-routeros bug:
 * when a query filter returns no results, node-routeros throws UNKNOWNREPLY: !empty
 * instead of returning an empty array. This catches that and returns [].
 */
async function safePrint(menu: (...args: any[]) => Promise<any[]>, path: string, args?: any[]): Promise<any[]> {
  try {
    return await menu(path, args || [])
  } catch (err: any) {
    if (String(err?.message || '').includes('!empty')) {
      return [] // no results — return empty array
    }
    throw err
  }
}

async function getRouterConfig(routerId: string) {
  const router = await prisma.router.findUnique({
    where: { id: routerId },
    select: {
      id: true,
      name: true,
      nasname: true,
      ipAddress: true,
      username: true,
      password: true,
      port: true,
      authMode: true,
      isActive: true,
    },
  })
  if (!router) return null
  const host = router.ipAddress || router.nasname
  if (!host || !router.username || !router.password) return null
  return router
}

export interface MikrotikResult {
  success: boolean
  action: string
  message: string
}

// ─── ARP Management (Static IP) ──────────────────────────────────────────────

export interface ArpEntryParams {
  ipAddress: string
  macAddress: string
  ownerId: string
  host: string
  port: number
  current: () => Promise<boolean>
  oldIpAddress?: string
}

export type ArpAction = 'create' | 'update' | 'delete'

/** Never adopt an unrelated static/dynamic ARP entry or delete by IP alone. */
export async function manageArpEntry(
  routerId: string, action: ArpAction, params: ArpEntryParams,
): Promise<MikrotikResult> {
  const router = await getRouterConfig(routerId)
  const { ipAddress, oldIpAddress, ownerId, host, port, current } = params
  if (!router?.isActive || router.id !== routerId || !ownerId || (router.ipAddress || router.nasname) !== host ||
      router.port !== port || !isIPv4(ipAddress) || (oldIpAddress && !isIPv4(oldIpAddress)) || !await current()) {
    return { success: false, action, message: 'ARP target unavailable' }
  }
  const marker = `hadramout:local:arp:${ownerId}`
  let api: RouterOSAPI | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    api = new RouterOSAPI({
      host, port, user: router.username || '', password: decryptSecretSafe(router.password), timeout: 15,
    })
    api.on('error', () => console.error('[ARP] Router connection failed'))
    await Promise.race([
      api.connect(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Connection timeout')), 20000)
      }),
    ])
    const menu = api.write.bind(api)
    async function ownedId(address: string) {
      const rows = await safePrint(menu, '/ip/arp/print', [`?address=${address}`])
      if (!rows.length) return null
      if (rows.length !== 1 || rows[0].address !== address || rows[0].comment !== marker ||
          !(rows[0]['.id'] || rows[0].id)) throw Error('Unverified ARP ownership')
      return rows[0]['.id'] || rows[0].id
    }
    const id = await ownedId(ipAddress)
    const old = action === 'update' && oldIpAddress && oldIpAddress !== ipAddress ? await ownedId(oldIpAddress) : null
    if (!await current()) throw Error('Target changed')
    if (action === 'delete') {
      if (id) await menu('/ip/arp/remove', [`=.id=${id}`])
    } else {
      const args = [id ? `=.id=${id}` : `=address=${ipAddress}`, `=comment=${marker}`]
      if (params.macAddress) args.push(`=mac-address=${params.macAddress}`)
      await menu(id ? '/ip/arp/set' : '/ip/arp/add', args)
      if (old && oldIpAddress) {
        if (await ownedId(oldIpAddress) !== old || !await current()) throw Error('Old binding changed')
        await menu('/ip/arp/remove', [`=.id=${old}`])
      }
    }
    return { success: true, action, message: 'ARP confirmed' }
  } catch {
    return { success: false, action, message: 'ARP change not confirmed' }
  } finally {
    clearTimeout(timer)
    try { if (api) await api.close() } catch { /* ignore */ }
  }
}

// ─── Hotspot User Management ─────────────────────────────────────────────────

export interface HotspotUserParams {
  current?: () => Promise<boolean>
  expected?: { id: string; updatedAt: Date; host: string; port: number }
  /** A billing update may only restore an already managed local record. */
  existingOnly?: boolean
  username: string
  password?: string
  profile?: string | null
  ipAddress?: string
  disabled?: boolean
  comment?: string
}

export type HotspotAction = 'create' | 'update' | 'delete'

/**
 * Manage Hotspot user on MikroTik router.
 * Uses /ip/hotspot/user to manage hotspot credentials.
 * Idempotent: create will update if user exists, delete is safe if absent.
 */
export async function manageHotspotUser(
  routerId: string,
  action: HotspotAction,
  params: HotspotUserParams & { oldUsername?: string; accountAuthType?: 'radius' | 'local' | 'unknown' },
): Promise<MikrotikResult> {
  const router = await getRouterConfig(routerId)
  if (!router) {
    return { success: false, action, message: 'Router not found or missing credentials' }
  }

  // Central P0 Policy: Check both router authMode AND account ownership before touching /ip/hotspot/user
  const [radiusCheck, voucherCheck, localUser] = await Promise.all([
    prisma.radcheck.findFirst({ where: { username: params.username }, select: { id: true } }),
    prisma.hotspotVoucher.findUnique({ where: { code: params.username }, select: { id: true } }),
    prisma.pppoeUser.findUnique({ where: { username: params.username }, select: { id: true, routerId: true, syncedToRadius: true, connectionType: true, approvalStatus: true, updatedAt: true } }),
  ])
  const expected = params.expected
  if ((localUser?.approvalStatus && localUser.approvalStatus !== 'approved') ||
      (expected && (!localUser || localUser.id !== expected.id || localUser.updatedAt.getTime() !== expected.updatedAt.getTime() ||
        (router.ipAddress || router.nasname) !== expected.host || router.port !== expected.port))) {
    return { success: false, action, message: 'Unapproved or changed sync target' }
  }
  const isRadiusAccount = Boolean(radiusCheck || voucherCheck || localUser?.syncedToRadius || params.accountAuthType === 'radius')
  const explicitlyLocal = localUser?.routerId === routerId && localUser.syncedToRadius === false &&
    localUser.connectionType === 'HOTSPOT'
  const guard = evaluateLocalHotspotWriteGuard(router, {
    username: params.username,
    accountAuthType: isRadiusAccount ? 'radius' : explicitlyLocal ? 'local' : 'unknown',
    assignedRouterId: localUser?.routerId,
    isRadiusManaged: isRadiusAccount,
  })
  if (!guard.allowed) {
    console.warn('[ARP_HOTSPOT_GUARD] Local write rejected')
    return {
      success: false,
      action,
      message: guard.reason || 'Blocked local Hotspot user write by central RADIUS policy',
    }
  }

  if (params.oldUsername && params.oldUsername !== params.username) { return { success: false, action, message: 'Local rename requires independently verified ownership of both identities' } }
  const ownerMarker = `hadramout:local:hotspot:${localUser!.id}`
  // A caller-supplied comment must not overwrite the identity marker.
  params = { ...params, comment: ownerMarker }
  const host = router.ipAddress || router.nasname
  const apiPort = router.port || 8728
  let api: any
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    api = new RouterOSAPI({
      host,
      port: apiPort,
      user: router.username || '',
      password: decryptSecretSafe(router.password),
      timeout: 15,
    })
    api.on('error', () => console.error('[HOTSPOT] Router connection failed'))
    await Promise.race([
      api.connect(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Connection timeout')), 20000)
      }),
    ])
    const menu = api.write.bind(api)

    const matched = await safePrint(menu, '/ip/hotspot/user/print', [`?name=${params.username}`])
    if (matched.length > 1 || matched.some(u => u.name !== params.username || u.comment !== ownerMarker)) {
      return { success: false, action, message: 'Local account collision or unverified ownership' }
    }
    if (params.current && !await params.current()) {
      return { success: false, action, message: 'Sync target changed' }
    }
    if (action === 'delete') {
      const users = matched
      if (users.length === 0) {
        return { success: true, action, message: `Hotspot user ${params.username} already absent` }
      }
      for (const u of users) {
        const id = u['.id'] || u.id
        if (id) await menu('/ip/hotspot/user/remove', [`=.id=${id}`])
      }
      return { success: true, action, message: `Hotspot user ${params.username} deleted` }
    }

    if (action === 'create') {
      if (!params.username) {
        return { success: false, action, message: 'Username required for hotspot create' }
      }
      const existing = matched
      const disabledVal = params.disabled ? 'yes' : 'no'
      if (existing.length > 0) {
        const id = existing[0]['.id'] || existing[0].id
        const upd: string[] = [`=.id=${id}`, `=disabled=${disabledVal}`]
        if (params.password !== undefined) upd.push(`=password=${params.password}`)
        if (params.profile) upd.push(`=profile=${params.profile}`)
        if (params.ipAddress) upd.push(`=address=${params.ipAddress}`)
        if (params.comment !== undefined) upd.push(`=comment=${params.comment}`)
        await menu('/ip/hotspot/user/set', upd)
        return { success: true, action, message: `Hotspot user ${params.username} updated (was existing)` }
      }
      const entry: string[] = [
        `=name=${params.username}`,
        `=password=${params.password || ''}`,
        `=disabled=${disabledVal}`,
      ]
      if (params.profile) entry.push(`=profile=${params.profile}`)
      if (params.ipAddress) entry.push(`=address=${params.ipAddress}`)
      if (params.comment !== undefined) entry.push(`=comment=${params.comment}`)
      await menu('/ip/hotspot/user/add', entry)
      return { success: true, action, message: `Hotspot user ${params.username} created` }
    }

    if (action === 'update') {
      // Same username — update in place
      const existing = matched
      if (existing.length === 0) {
        if (params.existingOnly) {
          return { success: false, action, message: 'Managed local Hotspot user missing' }
        }
        // Not found — create instead
        const disabledVal = params.disabled ? 'yes' : 'no'
        const entry: string[] = [
          `=name=${params.username}`,
          `=password=${params.password || ''}`,
          `=disabled=${disabledVal}`,
        ]
        if (params.profile) entry.push(`=profile=${params.profile}`)
        if (params.ipAddress) entry.push(`=address=${params.ipAddress}`)
        if (params.comment !== undefined) entry.push(`=comment=${params.comment}`)
        await menu('/ip/hotspot/user/add', entry)
        return { success: true, action, message: `Hotspot user ${params.username} created (was missing on update)` }
      }
      const id = existing[0]['.id'] || existing[0].id
      const disabledVal = params.disabled ? 'yes' : 'no'
      const upd: string[] = [`=.id=${id}`, `=disabled=${disabledVal}`]
      if (params.password !== undefined) upd.push(`=password=${params.password}`)
      if (params.profile) upd.push(`=profile=${params.profile}`)
      if (params.ipAddress !== undefined) upd.push(`=address=${params.ipAddress}`)
      if (params.comment !== undefined) upd.push(`=comment=${params.comment}`)
      await menu('/ip/hotspot/user/set', upd)
      return { success: true, action, message: `Hotspot user ${params.username} updated` }
    }

    return { success: false, action, message: `Unknown action: ${action}` }
  } catch {
    return { success: false, action, message: 'Hotspot change not confirmed' }
  } finally {
    clearTimeout(timer)
    try { if (api) await api.close() } catch { /* ignore */ }
  }
}

// ─── Hotspot session kick ────────────────────────────────────────────────────

/**
 * Kick active hotspot session for a user.
 * Returns number of sessions kicked.
 */
export async function kickHotspotSession(routerId: string, username: string): Promise<number> {
  const router = await getRouterConfig(routerId)
  if (!router) return 0

  const host = router.ipAddress || router.nasname
  const apiPort = router.port || 8728
  let api: any
  try {
    api = new RouterOSAPI({
      host,
      port: apiPort,
      user: router.username || '',
      password: decryptSecretSafe(router.password),
      timeout: 15,
    })
    await Promise.race([
      api.connect(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`connect timeout for ${host}:${apiPort} after 20s`)), 20000)
      ),
    ])
    // node-routeros throws UNKNOWNREPLY: !empty when query returns no results
    let active: Array<any> = []
    try {
      active = (await api.write('/ip/hotspot/active/print', [`?user=${username}`])) as Array<any>
    } catch (queryErr: any) {
      if (queryErr?.errno === 'UNKNOWNREPLY' || String(queryErr?.message || '').includes('!empty')) {
        return 0 // no active session — nothing to kick
      }
      throw queryErr
    }
    let kicked = 0
    for (const session of active) {
      const id = session['.id'] || session.id
      if (id) {
        try {
          await api.write('/ip/hotspot/active/remove', [`=.id=${id}`])
          kicked++
        } catch (e) {
          console.error(`[HOTSPOT_KICK] Failed to remove session ${id} for ${username}:`, e)
        }
      }
    }
    return kicked
  } catch (e: any) {
    console.error(`[HOTSPOT_KICK] Failed for ${username} on router ${router.name}:`, e?.message || e)
    return 0
  } finally {
    try { if (api) await api.close() } catch { /* ignore */ }
  }
}
