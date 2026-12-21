import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import type { OperatorScope } from '../auth/tenant-scope.ts'
import { ensure, id, scopeFilter } from './policy.ts'

const prefix = 'antennas.push.'
const hash = (value: string) => createHash('sha256').update(value).digest('base64url').slice(0, 40)
const account = (user: string) => prefix + hash(user) + '.'
const keyFor = (user: string, network: string) => account(user) + hash(network)
const record = z.strictObject({ admin: id, network: id })
const change = z.strictObject({ routerId: id, subscribed: z.boolean() })

// Self-service only. Current account, area, network and grants are checked again at delivery.
async function subscriptions(db: PrismaClient, user?: string) {
  const rows = await db.appFlag.findMany({
    where: { key: { startsWith: user ? account(user) : prefix } },
    select: { key: true, value: true },
  })
  return rows.flatMap(({ key, value }) => {
    if (!value) return []
    try {
      const row = record.parse(JSON.parse(value))
      return (!user || user === row.admin) && key === keyFor(row.admin, row.network) ? [row] : []
    } catch {
      return []
    }
  })
}

export async function recipientList(
  db: PrismaClient,
): Promise<{ admin: string; network: string; site?: string }[]> {
  if (process.env.ANTENNA_RECIPIENTS !== undefined) return JSON.parse(process.env.ANTENNA_RECIPIENTS || '[]')
  return subscriptions(db)
}

export async function subscriptionPanel(db: PrismaClient, scope: OperatorScope, networks: { id: string }[]) {
  if (process.env.ANTENNA_RECIPIENTS !== undefined) return { external: true, networks: [] }
  const active = new Set(networks.map((r) => r.id))
  const own = await subscriptions(db, scope.userId)
  return { external: false, networks: own.map((row) => row.network).filter((key) => active.has(key)) }
}

export async function subscribe(db: PrismaClient, scope: OperatorScope, data: unknown) {
  scopeFilter(scope)
  ensure(process.env.ANTENNA_RECIPIENTS === undefined, 'يدير الخادم قائمة المستلمين', 409)
  const { routerId, subscribed } = change.parse(data)
  ensure(scope.isGlobal || scope.allowedRouterIds?.includes(routerId))
  const key = keyFor(scope.userId, routerId)
  const value = JSON.stringify({ admin: scope.userId, network: routerId })
  ensure(value.length <= 255, 'معرّف طويل', 400)
  return db.$transaction(async (tx) => {
    ensure(await tx.router.count({ where: { id: routerId, isActive: true } }), 'الشبكة غير متاحة', 404)
    if (subscribed) await tx.appFlag.upsert({ where: { key }, create: { key, value }, update: { value } })
    else await tx.appFlag.deleteMany({ where: { key } })
    await tx.activityLog.create({
      data: {
        userId: scope.userId,
        username: scope.username,
        userRole: scope.role,
        module: 'antennas',
        action: subscribed ? 'ANTENNA_PUSH_JOIN' : 'ANTENNA_PUSH_LEAVE',
        description: 'تغيير اشتراك تنبيهات الأنتينات',
        metadata: JSON.stringify({ routerId }),
      },
    })
    return { id: routerId }
  })
}
