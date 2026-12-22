import { activateVoucher } from './voucher-activation';
import type { Prisma } from '@prisma/client';
import 'server-only'
import { prisma } from '@/server/db/client'
import { hotspotRateReply, hotspotVoucherGroup } from '@/lib/hotspot-speed'

/**
 * Sync hotspot profile to RADIUS radgroupreply table
 */
export async function syncProfileToRadius(profileId: string) {
  try {
    const profile = await prisma.hotspotProfile.findUnique({
      where: { id: profileId }
    })

    if (!profile) {
      throw new Error('Profile not found')
    }

    const groupName = profile.groupProfile || `hs-${profile.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`

    // An inherited group name can be shared by multiple Hotspot/PPPoE plans.
    // Do not erase or overwrite shared reply rules when editing one plan.
    const [otherHotspot, otherPppoe] = await Promise.all([
      prisma.hotspotProfile.count({ where: { id: { not: profile.id }, groupProfile: groupName } }),
      prisma.pppoeProfile.count({ where: { groupName } }),
    ])
    if (otherHotspot || otherPppoe) return { success: true, groupName, sharedGroup: true }
    await prisma.$transaction(async tx => {
      await tx.radgroupreply.deleteMany({
        where: { groupname: groupName, attribute: { in: ['Mikrotik-Rate-Limit', 'Simultaneous-Use'] } }
      })
      await tx.radgroupreply.createMany({
        data: [
          ...hotspotRateReply(groupName, profile.speed),
          { groupname: groupName, attribute: 'Simultaneous-Use', op: ':=', value: profile.sharedUsers.toString() }
        ]
      })
    })
    return { success: true, groupName, sharedGroup: false }
  } catch (error) {
    console.error('Sync profile to RADIUS error:', error)
    throw error
  }
}

/**
 * Sync single voucher to RADIUS
 * Structure like production:
 * - radcheck: password only
 * - radusergroup: username -> unique group per voucher (hotspot-{profile}-{code})
 * - radgroupreply: unique group -> Mikrotik-Group + Rate-Limit + Session-Timeout
 * 
 * @param voucherIdOrCode - voucher ID or code (for direct sync with custom password)
 * @param customPassword - optional custom password (if different from username)
 * @param customGroupProfile - optional custom group profile
 * @param options - additional options like nasIpAddress, lockMac
 */
export async function syncVoucherToRadius(
  voucherIdOrCode: string, 
  customPassword?: string,
  customGroupProfile?: string,
  _options?: { nasIpAddress?: string; lockMac?: boolean },
  db: Prisma.TransactionClient = prisma
) {
  try {
    // Try to find by ID first, then by code
    let voucher = await db.hotspotVoucher.findUnique({
      where: { id: voucherIdOrCode },
      include: { profile: true, router: true }
    })

    if (!voucher) {
      voucher = await db.hotspotVoucher.findUnique({
        where: { code: voucherIdOrCode },
        include: { profile: true, router: true }
      })
    }

    if (!voucher) {
      throw new Error('Voucher not found')
    }

    // A credential repair must never reactivate a disabled or expired voucher.
    if (voucher.pausedAt || voucher.status === 'EXPIRED' || (voucher.expiresAt && voucher.expiresAt <= new Date()) ||
        await db.radcheck.findFirst({ where: { username: voucher.code, attribute: 'Auth-Type', value: 'Reject' }, select: { id: true } })) {
      throw new Error('الكرت موقوف أو منتهي. لا يمكن تفعيله بالمزامنة.')
    }

    // Generate unique group name per voucher: hotspot-{profileName}-{voucherCode}
    const profileName = voucher.profile.name.toLowerCase().replace(/[^a-z0-9]/g, '')
    const uniqueGroupName = `hotspot-${profileName}-${voucher.code}`
    
    // MikroTik profile name from groupProfile or use default
    const mikrotikProfile = customGroupProfile || voucher.profile.groupProfile || 'HADRAMOUT'

    const mode = String(voucher.voucherType || 'same').trim().toLowerCase();
    const isUsernameOnly = ['username_only', 'username-only', 'user_only', 'no_password'].includes(mode);
    const separate = ['different', 'separate', 'user_pass'].includes(mode);
    if (!isUsernameOnly && !separate && mode !== 'same') throw new Error('نمط الكرت غير صالح');
    if (separate && (!voucher.password || voucher.password === voucher.code)) throw new Error('كلمة المرور المستقلة غير صالحة');
    const password = isUsernameOnly ? '' : separate ? voucher.password! : voucher.code;
    if (customPassword !== undefined && customPassword !== password) throw new Error('بيانات الكرت غير متطابقة');

    // 1. Sync radcheck according to login mode (username_only | same | different)
    if (isUsernameOnly) {
      await db.radcheck.deleteMany({
        where: { username: voucher.code, attribute: 'Cleartext-Password', nas_identifier: null }
      })
      const existingAuthType = await db.radcheck.findFirst({
        where: { username: voucher.code, attribute: 'Auth-Type', nas_identifier: null }
      })
      if (existingAuthType) {
        const updated = await db.radcheck.updateMany({
          where: { id: existingAuthType.id, value: { not: 'Reject' } },
          data: { op: ':=', value: 'Accept' }
        })
        if (!updated.count) throw new Error('تغيّرت حالة الكرت أثناء المزامنة.')
      } else {
        await db.radcheck.create({
          data: {
            username: voucher.code,
            attribute: 'Auth-Type',
            op: ':=',
            value: 'Accept'
          }
        })
      }
    } else {
      await db.radcheck.deleteMany({
        where: { username: voucher.code, attribute: 'Auth-Type', nas_identifier: null, value: { not: 'Reject' } }
      })
      const existingRadcheck = await db.radcheck.findFirst({
        where: { username: voucher.code, attribute: 'Cleartext-Password', nas_identifier: null }
      })
      if (existingRadcheck) {
        await db.radcheck.update({
          where: { id: existingRadcheck.id },
          data: { value: password }
        })
      } else {
        await db.radcheck.create({
          data: {
            username: voucher.code,
            attribute: 'Cleartext-Password',
            op: ':=',
            value: password
          }
        })
      }
    }

    // 2. Add to radusergroup (unique group per voucher)
    const existingRadusergroup = await db.radusergroup.findFirst({
      where: { username: voucher.code, groupname: uniqueGroupName, nas_identifier: null }
    })
    if (existingRadusergroup) {
      await db.radusergroup.update({
        where: { id: existingRadusergroup.id },
        data: { priority: 1 }
      })
    } else {
      await db.radusergroup.create({
        data: {
          username: voucher.code,
          groupname: uniqueGroupName,
          priority: 1
        }
      })
    }

    // 3. Create radgroupreply entries for this unique group
    await db.radgroupreply.deleteMany({
      where: { groupname: uniqueGroupName }
    })

    // Calculate session timeout in seconds
    // If voucher is already ACTIVE (has expiresAt), use remaining timeleft
    // so migration from local to RADIUS doesn't reset the voucher timer.
    // If voucher is WAITING (never used), use full validity duration.
    let sessionTimeout = 0
    if (voucher.status === 'ACTIVE' && voucher.expiresAt) {
      const now = new Date()
      const remainingMs = voucher.expiresAt.getTime() - now.getTime()
      sessionTimeout = Math.max(0, Math.floor(remainingMs / 1000))
      // If already expired, set to 0 (will be rejected by authorize route)
      if (sessionTimeout === 0) sessionTimeout = 1 // minimum 1s to avoid issues
    } else {
      switch (voucher.profile.validityUnit) {
        case 'MINUTES':
          sessionTimeout = voucher.profile.validityValue * 60
          break
        case 'HOURS':
          sessionTimeout = voucher.profile.validityValue * 3600
          break
        case 'DAYS':
          sessionTimeout = voucher.profile.validityValue * 86400
          break
        case 'MONTHS':
          sessionTimeout = voucher.profile.validityValue * 30 * 86400
          break
      }
    }

    // Add Mikrotik-Group (profile name in MikroTik)
    await db.radgroupreply.create({
      data: {
        groupname: uniqueGroupName,
        attribute: 'Mikrotik-Group',
        op: ':=',
        value: mikrotikProfile
      }
    })

    // Open speed has no rate attribute; group replacement above removes old limits.
    const rateRows = hotspotRateReply(uniqueGroupName, voucher.profile.speed)
    if (rateRows.length) await db.radgroupreply.createMany({ data: rateRows })

    // Add Session-Timeout
    await db.radgroupreply.create({
      data: {
        groupname: uniqueGroupName,
        attribute: 'Session-Timeout',
        op: ':=',
        value: sessionTimeout.toString()
      }
    })

    return { success: true, groupName: uniqueGroupName }
  } catch (error) {
    console.error('تعذرت مزامنة الكرت مع RADIUS.')
    throw error
  }
}

/**
 * Remove voucher from RADIUS
 * Also removes the unique radgroupreply entries
 */
export async function removeVoucherFromRadius(code: string) {
  try {
    const voucher = await prisma.hotspotVoucher.findUnique({
      where: { code },
      include: { profile: true }
    })

    if (voucher) {
      const profileName = voucher.profile.name.toLowerCase().replace(/[^a-z0-9]/g, '')
      const uniqueGroupName = `hotspot-${profileName}-${code}`
      
      await prisma.radgroupreply.deleteMany({
        where: { groupname: uniqueGroupName }
      })
    }

    await prisma.radcheck.deleteMany({
      where: { username: code }
    })

    await prisma.radusergroup.deleteMany({
      where: { username: code }
    })

    return { success: true }
  } catch (error) {
    console.error('Remove voucher from RADIUS error:', error)
    throw error
  }
}

/**
 * Sync voucher statuses from RADIUS radacct table.
 * For RADIUS-mode routers, active sessions are in radacct (acctstoptime IS NULL).
 * This updates voucher status to ACTIVE and sets firstLoginAt from acctstarttime.
 *
 * Expires vouchers past their deadline without inferring an accounting stop.
 */
export async function syncVoucherStatusFromRadius(): Promise<{
  activated: number;
  expired: number;
  total: number;
  errors: string[];
}> {
  const errors: string[] = [];
  const now = new Date();
  let activated = 0;
  let total = 0;

  try {
    // Recovery for missed post-auth calls. Only actual accounting starts on
    // the assigned RADIUS NAS are eligible. No synthetic session is created.
    const candidates = await prisma.$queryRaw<Array<{ code: string; started: Date }>>`
      SELECT v.code, MIN(a.acctstarttime) AS started
      FROM radacct a JOIN hotspot_vouchers v ON v.code = a.username
      JOIN nas n ON n.isActive = 1 AND n.authMode = 'radius'
        AND (n.nasname = a.nasipaddress OR n.ipAddress = a.nasipaddress)
        AND (v.routerId IS NULL OR v.routerId = n.id OR EXISTS (
          SELECT 1 FROM voucher_radius_grants g WHERE g.voucher_id=v.id AND g.owner_id=v.routerId AND g.router_id=n.id))
        AND NOT EXISTS (SELECT 1 FROM nas other WHERE other.id<>n.id
          AND (other.nasname=a.nasipaddress OR other.ipAddress=a.nasipaddress))
      WHERE a.acctstoptime IS NULL AND a.acctstarttime IS NOT NULL
        AND a.acctstarttime <= ${now} AND a.acctstarttime >= v.createdAt
        AND a.acctsessionid NOT LIKE 'hs-sync-%' AND a.acctsessionid NOT LIKE 'mt-sync-%'
        AND v.pausedAt IS NULL AND v.firstLoginAt IS NULL AND v.status IN ('WAITING','ACTIVE','SOLD')
      GROUP BY v.code ORDER BY started, v.code LIMIT 500`;
    total = candidates.length;
    for (const row of candidates) {
      try {
        if (await activateVoucher(prisma, row.code, row.started, now) === 'activated') activated++;
      } catch { errors.push('تعذر تثبيت أول استخدام لأحد الكروت'); }
    }
    const expired = await prisma.hotspotVoucher.updateMany({
      where: { status: { in: ['WAITING','ACTIVE','SOLD'] }, expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    return { activated, expired: expired.count, total: candidates.length, errors };
  } catch (error: unknown) {
    console.error('[hotspot_sync] Status recovery failed', error instanceof Error ? error.name : 'Error');
    errors.push('تعذّرت مزامنة حالة الكروت من سجل RADIUS');
    return { activated, expired: 0, total, errors };
  }
}

/**
 * Sync batch of vouchers to RADIUS
 */
export async function syncBatchToRadius(batchCode: string) {
  try {
    const vouchers = await prisma.hotspotVoucher.findMany({
      where: { batchCode },
      include: { profile: true }
    })

    let successCount = 0
    const errors = []

    for (const voucher of vouchers) {
      try {
        await syncVoucherToRadius(voucher.id)
        successCount++
      } catch (error: unknown) {
        errors.push({ voucherId: voucher.id, error: error instanceof Error ? error.message : String(error) })
      }
    }

    return {
      total: vouchers.length,
      successCount,
      failedCount: errors.length,
      errors
    }
  } catch (error) {
    console.error('Sync batch to RADIUS error:', error)
    throw error
  }
}


/** Update rate only on existing voucher-specific RADIUS groups; retain expiry and credentials. */
export async function syncExistingHotspotVoucherRates(profileId: string, previousName?: string) {
  const profile = await prisma.hotspotProfile.findUniqueOrThrow({ where: { id: profileId }, select: { name: true, speed: true } })
  let cursor: string | undefined
  let updated = 0
  while (true) {
    const vouchers = await prisma.hotspotVoucher.findMany({
      where: { profileId, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, code: true }, orderBy: { id: 'asc' }, take: 250,
    })
    if (!vouchers.length) break
    cursor = vouchers[vouchers.length - 1].id
    const expected = new Map<string, string>()
    for (const voucher of vouchers) {
      for (const name of new Set([profile.name, previousName ?? profile.name])) {
        expected.set(hotspotVoucherGroup(name, voucher.code), voucher.code)
      }
    }
    await prisma.$transaction(async tx => {
      const current = await tx.hotspotProfile.findUniqueOrThrow({ where: { id: profileId }, select: { name: true, speed: true } })
      if (current.name !== profile.name || current.speed !== profile.speed) throw new Error('Profile changed during rate sync')
      const memberships = await tx.radusergroup.findMany({
        where: { groupname: { in: [...expected.keys()] } },
        select: { groupname: true, username: true },
      })
      const owned = new Set<string>()
      const foreign = new Set<string>()
      for (const member of memberships) {
        if (expected.get(member.groupname) === member.username) owned.add(member.groupname)
        else foreign.add(member.groupname)
      }
      const groups = [...owned].filter(group => !foreign.has(group))
      if (!groups.length) return
      const replies = await tx.radgroupreply.findMany({
        where: { groupname: { in: groups } }, select: { groupname: true }, distinct: ['groupname'],
      })
      const existing = replies.map(r => r.groupname).filter(group => owned.has(group) && !foreign.has(group))
      if (!existing.length) return
      await tx.radgroupreply.deleteMany({ where: { groupname: { in: existing }, attribute: 'Mikrotik-Rate-Limit' } })
      const rows = existing.flatMap(group => hotspotRateReply(group, current.speed))
      if (rows.length) await tx.radgroupreply.createMany({ data: rows })
      updated += existing.length
    })
  }
  return updated
}
