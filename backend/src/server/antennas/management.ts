import { createHash } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { OperatorScope } from '../auth/tenant-scope.ts'
import { ensure, id, type Grant } from './policy.ts'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const managementKey = (router: string) => 'antennas.net.' + hash(router)
const servicePort = z.number().int().min(1).max(65535)
const cidr = z
  .string()
  .trim()
  .max(18)
  .refine((value) => {
    const [ip, bits, ...extra] = value.split('/')
    if (extra.length || !isIPv4(ip) || !/^(2[4-9]|3[0-2])$/.test(bits)) return false
    const [a, b, , last] = ip.split('.').map(Number)
    return (
      (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) &&
      last % 2 ** (32 - Number(bits)) === 0
    )
  })
// A fixed, small allowlist fits the existing central app_flags value.
// A server-supplied policy remains authoritative, even when malformed or empty.
const rule = z.strictObject({
  cidrs: z.array(cidr).min(1).max(6),
  ssh: z.array(servicePort).min(1).max(2),
  https: z.array(servicePort).max(2),
  snmp: z.array(servicePort).max(2),
  isolatedV2: z.boolean(),
})
const update = z.strictObject({
  routerId: id,
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  policy: rule.nullable(),
})
type Access = { scope: OperatorScope; grants: Grant[] }
const owner = (a: Access) =>
  a.scope.isGlobal &&
  !a.scope.isDenied &&
  a.scope.role === 'SUPER_ADMIN' &&
  a.grants.includes('configure') &&
  a.grants.includes('manage_credentials')

export function managementRules(routerId: string, value?: string | null) {
  if (process.env.ANTENNA_MANAGEMENT_NETWORKS !== undefined) return process.env.ANTENNA_MANAGEMENT_NETWORKS
  if (!value) return '{}'
  try {
    return JSON.stringify({ [routerId]: rule.parse(JSON.parse(value)) })
  } catch {
    return '{}'
  }
}

export async function managementPanel(db: PrismaClient, access: Access, networks: { id: string }[]) {
  if (!owner(access)) return undefined
  if (process.env.ANTENNA_MANAGEMENT_NETWORKS !== undefined) return { external: true, policies: [] }
  const flags = await db.appFlag.findMany({
    where: { key: { in: networks.map((n) => managementKey(n.id)) } },
    select: { key: true, value: true },
  })
  const values = new Map(flags.map((r) => [r.key, r.value]))
  const policies = networks.flatMap(({ id }) => {
    const value = values.get(managementKey(id))
    if (!value) return []
    let policy
    try {
      policy = rule.parse(JSON.parse(value))
    } catch {
      policy = null
    }
    return [{ routerId: id, revision: hash(value), policy }]
  })
  return { external: false, policies }
}

export async function saveManagement(db: PrismaClient, a: Access, data: unknown) {
  ensure(owner(a))
  ensure(
    process.env.ANTENNA_MANAGEMENT_NETWORKS === undefined,
    'قواعد الخادم لها الأولوية. راجع مسؤول الخادم.',
    409,
  )
  const parsed = update.safeParse(data)
  ensure(parsed.success, 'حدّد شبكة خاصة صحيحة من ‎/24 إلى ‎/32 ومنافذ من 1 إلى 65535.', 400)
  const { routerId, revision, policy } = parsed.data
  const key = managementKey(routerId)
  const value = policy && JSON.stringify(policy)
  ensure(!value || value.length <= 255, 'قلّل عدد القيم في هذه القاعدة.', 400)
  return db.$transaction(
    async (tx: Prisma.TransactionClient) => {
      const router = await tx.router.findFirst({
        where: { id: routerId, isActive: true },
        select: { id: true },
      })
      ensure(router, 'الشبكة غير متاحة', 404)
      const before = await tx.appFlag.findUnique({ where: { key } })
      ensure(
        (before?.value ? hash(before.value) : null) === revision,
        'تغيّرت القاعدة. حدّث الصفحة أولًا.',
        409,
      )
      if (value) await tx.appFlag.upsert({ where: { key }, create: { key, value }, update: { value } })
      else {
        ensure(before, 'لا توجد قاعدة محفوظة', 404)
        await tx.appFlag.delete({ where: { key } })
      }
      await tx.activityLog.create({
        data: {
          userId: a.scope.userId,
          username: a.scope.username,
          userRole: a.scope.role,
          module: 'antennas',
          action: value ? 'ANTENNA_NETWORK_SET' : 'ANTENNA_NETWORK_REMOVE',
          description: 'تغيير نطاق السماح لإدارة الأنتينات',
          metadata: JSON.stringify({ routerId, before: revision, after: value ? hash(value) : null }),
        },
      })
      return { id: routerId }
    },
    { isolationLevel: 'Serializable' },
  )
}
