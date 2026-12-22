import { isIPv4, isIPv6 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { lookup } from 'node:dns/promises'
import { z } from 'zod'
import type { OperatorScope } from '../auth/tenant-scope.ts'

export { enabled } from './runtime.ts'
export const grants = [
  'view',
  'create',
  'update',
  'delete',
  'monitor',
  'diagnostics',
  'view_stations',
  'manage_alerts',
  'reboot',
  'schedule',
  'configure',
  'backup',
  'restore',
  'firmware',
  'bulk_actions',
  'audit',
  'manage_credentials',
] as const
export type Grant = (typeof grants)[number]
export class Denied extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
export function ensure(value: unknown, message = 'غير مسموح ضمن هذا النطاق', status = 403): asserts value {
  if (!value) throw new Denied(message, status)
}
export function scopeFilter(scope: OperatorScope) {
  ensure(!scope.isDenied && (scope.isGlobal || scope.allowedRouterIds?.length))
  return scope.isGlobal
    ? {}
    : {
        routerId: { in: scope.allowedRouterIds! },
        ...(scope.allowedAreaId ? { areaId: scope.allowedAreaId } : {}),
      }
}
const text = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .regex(/^[^\p{Cc}\p{Cf}]*$/u)
export const id = text(191).min(1)
const number = (min: number, max: number, fallback: number) =>
  z.number().int().min(min).max(max).default(fallback)
const port = (value: number) => number(1, 65535, value)
export const limits = z
  .strictObject({
    down: number(2, 12, 3),
    up: number(2, 10, 2),
    weak: number(-100, -31, -75),
    recover: number(-99, -30, -70),
    drop: number(2, 50, 8),
    chain: number(1, 40, 5),
    noise: number(-110, -30, -85),
    snr: number(1, 60, 15),
    airtime: number(1, 100, 85),
    loss: number(1, 100, 5),
    latency: number(1, 5000, 100),
    cpu: number(1, 100, 90),
    memory: number(1, 100, 90),
    heat: number(35, 130, 80),
    capacity: number(0, 2000, 0),
    restarts: number(2, 20, 3),
    minEthernet: number(10, 1000, 100),
  })
  .refine((v) => v.recover > v.weak)
export const storedConfig = z
  .strictObject({
    site: text(100).min(1),
    tower: text(100).default(''),
    sector: text(100).default(''),
    group: text(80).default(''),
    peer: text(100).default(''),
    notes: text(500).default(''),
    link: z.enum(['PtP', 'PtMP', 'unknown']).default('unknown'),
    latitude: z.number().min(-90).max(90).nullable().default(null),
    longitude: z.number().min(-180).max(180).nullable().default(null),
    port: port(22),
    https: z.boolean().default(false),
    httpsPort: port(443),
    ping: z.boolean().default(false),
    snmp: z.enum(['off', 'v3', 'v2c']).default('off'),
    snmpPort: port(161),
    ifIndex: number(1, 65535, 1),
    alerts: z.boolean().default(true),
    poll: number(30, 3600, 60),
    reach: number(10, 300, 10),
    backup: z.enum(['off', 'daily', 'weekly', 'monthly']).default('off'),
    retain: number(1, 50, 7),
    limits: limits.prefault({}),
    trafficGroup: text(64)
      .default('')
      .transform((v) => v.normalize('NFKC').trim().toLowerCase()),
    countTraffic: z.boolean().default(false),
  })
  .refine(
    (v) => (v.latitude === null) === (v.longitude === null) && (!v.countTraffic || v.trafficGroup.length > 0),
  )
// Keep pre-fix records readable so an operator can correct a legacy index.
export const config = storedConfig.refine((v) => v.ifIndex <= 255)
export type Settings = z.output<typeof config>
const snmpSecret = z.string().regex(/^[A-Za-z0-9_@.+=:-]{8,100}$/)
export const credentials = z
  .strictObject({
    username: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
    password: z.string().min(1).max(256).optional(),
    privateKey: z.string().min(64).max(16384).optional(),
    passphrase: z.string().min(1).max(256).optional(),
    community: snmpSecret.optional(),
    snmpUser: z
      .string()
      .regex(/^[\w.-]{1,32}$/)
      .optional(),
    auth: snmpSecret.optional(),
    privacy: snmpSecret.optional(),
  })
  .refine((v) => !!v.password !== !!v.privateKey)
export type Credentials = z.output<typeof credentials>
export const pin = z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/)
export const registration = z.strictObject({
  name: text(100).min(1),
  routerId: id,
  areaId: id,
  host: text(253).min(1),
  fingerprint: pin,
  replaceArchived: z.boolean().optional(),
  config,
  credentials,
})
export const edit = z.strictObject({
  id,
  revision: z.number().int().positive(),
  name: text(100).min(1),
  config,
  credentials: credentials.optional(),
  fingerprint: pin.optional(),
})
export function validateCredentials(cfg: Settings, keys: Credentials) {
  ensure(
    cfg.snmp === 'off' || (cfg.snmp === 'v3' ? keys.snmpUser && keys.auth && keys.privacy : keys.community),
    'اعتماد SNMP غير مكتمل',
    400,
  )
}
const ipv4 = (s: string) => s.split('.').reduce((v, p) => v * 256 + Number(p), 0)
function matches(address: string, cidr: string) {
  const [net, bits, ...rest] = cidr.split('/')
  if (!isIPv4(net) || !/^([89]|[12]\d|3[012])$/.test(bits) || rest.length) return false
  const size = 2 ** (32 - Number(bits))
  return ipv4(net) % size === 0 && Math.floor(ipv4(address) / size) === ipv4(net) / size
}
// A failed local inspection is temporary, not a Denied decision. In particular,
// the collector must not quarantine a radio or record an outage in this case.
export class InterfaceInspectionUnavailable extends Error {
  readonly status = 503
  constructor() {
    super('تعذّر فحص واجهات الشبكة على الخادم. تحقّق من صلاحيات الخدمة ثم أعد المحاولة.')
  }
}

function isLocalAddress(address: string) {
  let snapshot: ReturnType<typeof networkInterfaces>
  try {
    snapshot = networkInterfaces()
  } catch {
    // Never attach the native error, interface names or addresses to a response or log.
    throw new InterfaceInspectionUnavailable()
  }
  let hasIPv4 = false
  for (const entries of Object.values(snapshot ?? {})) {
    if (!Array.isArray(entries) || !entries.length) throw new InterfaceInspectionUnavailable()
    for (const entry of entries) {
      if (entry?.family === 'IPv6' && isIPv6(entry.address)) continue
      if (entry?.family !== 'IPv4' || !isIPv4(entry.address)) throw new InterfaceInspectionUnavailable()
      if (entry.address === address) return true
      hasIPv4 = true
    }
  }
  if (!hasIPv4) throw new InterfaceInspectionUnavailable()
  return false
}

export function authorizeAddress(
  network: string,
  address: string,
  cfg: Settings,
  raw = process.env.ANTENNA_MANAGEMENT_NETWORKS,
) {
  const denied = 'العنوان أو المنفذ خارج شبكة الإدارة المعتمدة'
  ensure(
    isIPv4(address) &&
      ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].some((c) => matches(address, c)),
    denied,
  )
  let rules
  try {
    rules = JSON.parse(raw || '{}')
  } catch {
    throw new Denied(denied, 403)
  }
  ensure(rules && typeof rules === 'object' && !Array.isArray(rules) && Object.hasOwn(rules, network), denied)
  const policy = rules[network]
  ensure(policy && typeof policy === 'object' && !Array.isArray(policy), denied)
  for (const field of ['cidrs', 'ssh', 'https', 'snmp']) {
    const values = policy[field]
    if (values !== undefined)
      ensure(Array.isArray(values) && values.length <= (field === 'cidrs' ? 1024 : 32), denied)
  }
  const parsed = z
    .strictObject({
      cidrs: z.array(z.string()).min(1),
      ssh: z.array(z.number()).default([22]),
      https: z.array(z.number()).default([443]),
      snmp: z.array(z.number()).default([161]),
      isolatedV2: z.boolean().default(false),
    })
    .safeParse(policy)
  ensure(parsed.success, denied)
  const r = parsed.data
  ensure(
    r.cidrs.some((c) => matches(address, c)) &&
      r.ssh.includes(cfg.port) &&
      (!cfg.https || r.https.includes(cfg.httpsPort)) &&
      (cfg.snmp === 'off' || (r.snmp.includes(cfg.snmpPort) && (cfg.snmp !== 'v2c' || r.isolatedV2))),
    denied,
  )
  ensure(!isLocalAddress(address), denied)
}
export async function resolveHost(host: string, routerId: string, cfg: Settings, rules = process.env.ANTENNA_MANAGEMENT_NETWORKS) {
  let address = host
  if (!isIPv4(host)) {
    ensure(
      /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/i.test(host),
      'اسم المضيف غير صالح',
      400,
    )
    const rows = await lookup(host, { all: true }).catch(() => [])
    ensure(rows.length === 1 && rows[0].family === 4, 'يلزم عنوان IPv4 وحيد وثابت', 400)
    address = rows[0].address
  }
  authorizeAddress(routerId, address, cfg, rules)
  return address
}
