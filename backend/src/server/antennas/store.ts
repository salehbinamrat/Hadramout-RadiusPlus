import { managementKey, managementRules } from './management.ts'
import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient, antennaNode } from '@prisma/client'
import { decryptSecret, encryptSecret, isEncryptedSecret, withVaultReader } from '../crypto/secret-vault.ts'
import { ensure, credentials, authorizeAddress, type Credentials, type Settings } from './policy.ts'
import type { Identity } from './telemetry.ts'
export type Db = PrismaClient
export type Tx = Prisma.TransactionClient
export const json = (v: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v))
export const digest = (v: string) => createHash('sha256').update(v).digest('hex')
export const bind = (id: string, value: unknown) => encryptSecret(JSON.stringify({ id, value }))
export function open(id: string, vault: string) {
  ensure(isEncryptedSecret(vault), 'بيانات مشفرة مطلوبة')
  return unpack(id, decryptSecret(vault))
}
function unpack(id: string, plaintext: string) {
  const data = JSON.parse(plaintext)
  ensure(data.id === id, 'تعارض هوية السجل')
  return data.value as unknown
}
export function keys(row: antennaNode): Credentials {
  return credentials.parse(open(row.id, row.vault))
}
export type ReadCredentials = (row: antennaNode) => Credentials | Promise<Credentials>
export function withWorkerCredentials<T>(run: (read: ReadCredentials) => Promise<T>) {
  return withVaultReader((decrypt) =>
    run(async (row) => credentials.parse(unpack(row.id, await decrypt(row.vault)))),
  )
}
export async function guard(db: Tx, row: { address: string; routerId: string; areaId: string }, c: Settings) {
  // Check the live policy in one snapshot. Never cache an allowed device,
  // or read router credentials into the worker.
  const allowed = await db.$queryRaw<{ allowed: number; policy: string | null }[]>`
    SELECT 1 AS allowed, (SELECT value FROM app_flags WHERE \x60key\x60 = ${managementKey(row.routerId)}) AS policy
    WHERE EXISTS (SELECT 1 FROM nas WHERE id = ${row.routerId} AND isActive = 1)
      AND EXISTS (SELECT 1 FROM pppoe_areas WHERE id = ${row.areaId} AND isActive = 1)
      AND NOT EXISTS (SELECT 1 FROM nas WHERE ipAddress = ${row.address} OR nasname = ${row.address})`
  ensure(allowed.length === 1, 'مسار الإدارة غير متاح أو العنوان مسجل للراوتر')
  authorizeAddress(row.routerId, row.address, c, managementRules(row.routerId, allowed[0].policy))
}
export function audit(
  tx: Tx,
  nodeId: string,
  actor: string,
  code: string,
  context: Record<string, unknown> = {},
) {
  return tx.antennaEvent.create({ data: { nodeId, kind: 'AUDIT', actor, code, context: json(context) } })
}
export async function saveSnapshot(
  tx: Tx,
  nodeId: string,
  actor: string,
  identity: Identity,
  body: string,
  retain: number,
) {
  ensure(
    body.length <= 524288 &&
      body.split('\n').filter((line) => /^[\w.-]+=/.test(line)).length >= 2 &&
      !body.includes('\0'),
    'صيغة نسخة غير صالحة',
  )
  const last = await tx.antennaSnapshot.findFirst({
    where: { nodeId },
    orderBy: { at: 'desc' },
    select: { digest: true },
  })
  const hash = digest(body)
  const vault = bind(nodeId, { body, identity })
  ensure(
    snapshotBody(nodeId, { vault, digest: hash, identity }, identity) === body,
    'فشل اختبار سلامة النسخة',
  )
  await tx.antennaSnapshot.create({ data: { nodeId, actor, digest: hash, vault, identity: json(identity) } })
  const expired = await tx.antennaSnapshot.findMany({
    where: { nodeId },
    orderBy: { at: 'desc' },
    skip: retain,
    select: { id: true },
  })
  if (expired.length)
    await tx.antennaSnapshot.deleteMany({ where: { nodeId, id: { in: expired.map((v) => v.id) } } })
  await audit(tx, nodeId, actor, 'BACKUP_OK')
  return last ? last.digest !== hash : false
}
export function snapshotBody(
  id: string,
  s: { vault: string; digest: string; identity: unknown },
  expected: Identity,
  purpose: 'compatible' | 'archive' = 'compatible',
) {
  const data = open(id, s.vault) as { body: string; identity: Identity }
  const stored = s.identity as Identity
  for (const k of ['mac', 'model', 'sku', 'family', 'firmware', 'build'] as const)
    ensure(
      data.identity[k] === stored[k] &&
        (stored[k] === expected[k] || (purpose === 'archive' && (k === 'firmware' || k === 'build'))),
      'النسخة لا تطابق هوية الجهاز والإصدار',
    )
  ensure(data.identity.mac && digest(data.body) === s.digest, 'تلف النسخة')
  return data.body
}
export function changedKeys(a: string, b: string) {
  const parse = (raw: string) =>
    new Map(
      raw
        .split('\n')
        .filter((x) => /^[\w.-]{1,80}=/.test(x))
        .map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]),
    )
  const before = parse(a),
    after = parse(b)
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((k) => before.get(k) !== after.get(k))
    .sort()
}
