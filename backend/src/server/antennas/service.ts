import { subscribe, subscriptionPanel } from './subscriptions.ts'
import { managementKey, managementRules, managementPanel, saveManagement } from './management.ts'
import { alignmentAvailable } from './runtime.ts'
import { fleetHistory } from './report.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { buildOperatorScope, type OperatorScope } from '../auth/tenant-scope.ts'
import {
  storedConfig as config,
  limits,
  Denied,
  edit,
  ensure,
  id,
  registration,
  resolveHost,
  scopeFilter,
  validateCredentials,
  type Grant,
  type Settings,
} from './policy.ts'
import {
  audit,
  bind,
  digest,
  changedKeys,
  type Db,
  type Tx,
  guard,
  json,
  keys,
  snapshotBody,
} from './store.ts'
import { diagnose, health, summary, type Hour, type Metrics } from './analysis.ts'
import type { Identity } from './telemetry.ts'
import type { Last } from './worker.ts'

export type Access = { scope: OperatorScope; grants: Grant[] }
function allow(a: Access, ...actions: Grant[]) {
  ensure(['view', ...actions].every((g) => a.grants.includes(g as Grant)))
  return scopeFilter(a.scope)
}
// The existing unique activeKey is a transactional reservation. No schema
// change or locks on NAS/RADIUS rows. Older assignments are checked as well.
async function assignPath(tx: Tx, nodeId: string, routerId: string, settings: Settings) {
  await tx.antennaEvent.deleteMany({ where: { nodeId, kind: 'PATH' } })
  if (!settings.countTraffic) return
  const path = settings.trafficGroup
  const others = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM antenna_nodes WHERE routerId=${routerId} AND id<>${nodeId}
      AND state<>'ARCHIVED' AND JSON_VALUE(config,'$.countTraffic')=1
      AND LOWER(TRIM(JSON_VALUE(config,'$.trafficGroup')))=${path} LIMIT 1`)
  ensure(!others.length, 'سبق اعتماد طرف لهذا المسار', 409)
  await tx.antennaEvent.create({
    data: {
      nodeId,
      kind: 'PATH',
      code: 'RESERVED',
      activeKey: 'path:' + digest(JSON.stringify([routerId, path])),
    },
  })
}
function alertPolicy(c: Settings) {
  return {
    alerts: c.alerts,
    limits: c.limits,
    site: c.site,
    tower: c.tower,
    sector: c.sector,
    ping: c.ping,
    poll: c.poll,
    reach: c.reach,
  }
}
const names = { id: true, name: true }
const safe = {
  ...names,
  routerId: true,
  areaId: true,
  address: true,
  state: true,
  revision: true,
  identity: true,
  mac: true,
  config: true,
  latest: true,
  request: true,
  fastUntil: true,
  lastSeen: true,
  lastBackup: true,
  maintenanceFrom: true,
  maintenanceTo: true,
  nextCheck: true,
  createdAt: true,
}
const baseQuery = z.strictObject({
  q: z.string().trim().max(100).default(''),
  id: id.optional(),
  notifications: z.literal('1').optional(),
  days: z.enum(['1', '7', '30']).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  events: z.coerce.number().int().min(1).max(10000).default(1),
})
export async function readPanel(db: Db, a: Access, params: URLSearchParams) {
  const where: Prisma.antennaNodeWhereInput = { ...allow(a), state: { not: 'ARCHIVED' } }
  const { id: which, days, from, to, page, events, q, notifications } = baseQuery.parse(Object.fromEntries(params))
  const term = q.replace(/[\%_]/g, '\\$&')
  const matches = {
    ...where,
    ...(term
      ? { OR: [{ name: { contains: term } }, { address: { contains: term } }, { mac: { contains: term } }] }
      : {}),
  }
  const network = a.scope.isGlobal
    ? Prisma.empty
    : Prisma.sql` AND routerId IN (${Prisma.join(a.scope.allowedRouterIds!)})`
  const area = a.scope.allowedAreaId ? Prisma.sql` AND areaId=${a.scope.allowedAreaId}` : Prisma.empty
  const fleet = which
    ? []
    : await db.$queryRaw<
        Array<{
          id: string
          name: string
          routerId: string
          areaId: string
          state: string
          mac: string | null
          config: string
          latest: string | null
        }>
      >(Prisma.sql`
 SELECT id,name,routerId,areaId,state,mac,config,JSON_REMOVE(latest,'$.stations') AS latest
 FROM antenna_nodes WHERE state <> 'ARCHIVED' ${network} ${area} ORDER BY id LIMIT 1001`)
  const overview = fleet.slice(0, 1000).map((n) => {
    const c = config.parse(typeof n.config === 'string' ? JSON.parse(n.config) : n.config)
    const m: Metrics = typeof n.latest === 'string' ? JSON.parse(n.latest) : (n.latest ?? {})
    const fresh = !!m.at && Date.now() - m.at <= c.poll * 3000
    return {
      id: n.id,
      name: n.name,
      network: n.routerId,
      area: n.areaId,
      state: n.state,
      mac: n.mac,
      site: c.site,
      tower: c.tower,
      sector: c.sector,
      group: c.group,
      peer: c.peer,
      latitude: c.latitude,
      longitude: c.longitude,
      trafficGroup: c.countTraffic ? c.trafficGroup : null,
      signal: fresh ? m.signal : null,
      tx: fresh ? m.txMbps : null,
      rx: fresh ? m.rxMbps : null,
      count: fresh ? m.count : null,
      latency: fresh ? m.latency : null,
      weak: fresh && m.signal != null && m.signal < c.limits.weak,
      noisy: fresh && m.noise != null && m.noise > c.limits.noise,
      score: fresh ? health(m, c).score : null,
      stale: !fresh,
    }
  })
  const routers = a.scope.isGlobal ? {} : { id: { in: a.scope.allowedRouterIds ?? [] } }
  const areas: Prisma.pppoeAreaWhereInput = a.scope.isGlobal
    ? {}
    : a.scope.allowedAreaId
      ? { id: a.scope.allowedAreaId }
      : {
          OR: [
            { users: { some: { routerId: { in: a.scope.allowedRouterIds ?? [] } } } },
            { networkDevices: { some: { routerId: { in: a.scope.allowedRouterIds ?? [] } } } },
          ],
        }
  const [nodes, total, networks, locations, beat, backlog, alerts, active, log] = await Promise.all([
    which
      ? []
      : db.antennaNode.findMany({
          where: matches,
          select: safe,
          take: 100,
          skip: (page - 1) * 100,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
    which ? 0 : db.antennaNode.count({ where: matches }),
    db.router.findMany({ where: { ...routers, isActive: true }, select: names, orderBy: { name: 'asc' } }),
    db.pppoeArea.findMany({ where: { ...areas, isActive: true }, select: names, orderBy: { name: 'asc' } }),
    db.appFlag.findUnique({ where: { key: 'antennas.heartbeat' } }),
    which ? null : db.antennaNode.aggregate({
      where: { AND: [where, { state: { notIn: ['BLOCKED', 'ARCHIVED'] }, nextCheck: { lt: new Date() },
        OR: [{leaseUntil:null},{leaseUntil:{lt:new Date()}}] }] },
      _count: { _all: true }, _min: { nextCheck: true },
    }),
    db.antennaEvent.findMany({
      where: {
        node: { ...where, ...(which ? { id: which } : {}) },
        kind: { in: ['ALERT', 'RECOVERY', 'SYSLOG', 'CHANGE'] },
      },
      omit: { context: true },
      include: { node: { select: names } },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: 50,
      skip: (events - 1) * 50,
    }),
    db.antennaEvent.count({
      where: { node: { ...where, ...(which ? { id: which } : {}) }, kind: 'ALERT', resolved: null },
    }),
    a.grants.includes('audit')
      ? db.antennaEvent.findMany({
          where: { node: { ...scopeFilter(a.scope), ...(which ? { id: which } : {}) }, kind: 'AUDIT' },
          omit: { context: true },
          include: { node: { select: names } },
          orderBy: { at: 'desc' },
          take: 100,
        })
      : [],
  ])
  function present(n: (typeof nodes)[number], detail = false) {
    const settings = config.parse(n.config)
    const { stations, fieldSeries, ...metrics } = (n.latest ?? {}) as Last
    const stale = !metrics.at || Date.now() - metrics.at > settings.poll * 3000
    return {
      ...n,
      stale,
      config: settings,
      latest: {
        ...metrics,
        ...(detail && a.grants.includes('diagnostics') ? { fieldSeries } : {}),
        ...(detail && a.grants.includes('view_stations')
          ? { stations: stations?.map(({ counter, ...station }) => station) ?? null }
          : {}),
      },
      health: stale ? { score: null, reasons: [] } : health(metrics, settings),
    }
  }
  const common = {
    overview,
    limited: fleet.length > 1000,
    fast: alignmentAvailable(),
    subscriptions: !which && notifications
      ? await subscriptionPanel(db, a.scope, networks) : undefined,
    management: which ? undefined : await managementPanel(db, a, networks),
    nodes: nodes.map((n) => present(n)),
    total,
    networks,
    locations,
    alerts,
    active,
    log,
    grants: a.grants,
    heartbeat: beat?.value ?? null,
    backlog: backlog && {
      count: backlog._count._all,
      seconds: backlog._min.nextCheck ? Math.max(0, Math.floor((Date.now() - +backlog._min.nextCheck)/1000)) : 0,
    },
  }
  if (!which) {
    const [issues, report] = await Promise.all([
      db.antennaEvent.groupBy({
        by: ['code', 'ackBy'],
        where: { node: where, kind: 'ALERT', resolved: null },
        _count: { _all: true },
      }),
      days ? fleetHistory(db, network, area, allow(a), Number(days)) : undefined,
    ])
    const count = (test: (e: (typeof issues)[number]) => boolean) =>
      issues.filter(test).reduce((n, e) => n + e._count._all, 0)
    return {
      ...common,
      unread: count((e) => !e.ackBy),
      failedBackups: count((e) => e.code === 'BACKUP'),
      report,
    }
  }
  const node = await db.antennaNode.findFirst({
    where: { ...where, id: which },
    select: { ...safe, fingerprint: true },
  })
  ensure(node, 'الجهاز غير متاح', 404)
  const end = to ? new Date(to) : new Date(),
    start = from ? new Date(from) : new Date(+end - 3600000)
  ensure(+end > +start && +end - +start <= 120 * 86400000, 'اختر فترة ضمن 120 يومًا', 400)
  const hourly = +end - +start > 12 * 3600000 || +start < Date.now() - 2 * 86400000
  // Hour buckets describe [at, at + 1h). Never include partial buckets
  // outside the requested interval or invent values for missing raw data.
  const hour = 3600000
  const first = hourly ? new Date(Math.ceil(+start / hour) * hour) : start
  const until = hourly ? new Date(Math.floor(+end / hour) * hour) : end
  const range = { nodeId: node.id, at: { gte: first, ...(hourly || to ? { lt: until } : { lte: until }) } }
  const interval = config.parse(node.config).poll
  const history = hourly
    ? (await db.antennaHour.findMany({ where: range, orderBy: { at: 'asc' }, take: 2881 })).map((h) => ({
        at: +h.at,
        ...summary(h.summary as unknown as Hour),
      }))
    : (await db.antennaSample.findMany({ where: range, orderBy: { at: 'desc' }, take: 2400 }))
        .reverse()
        .map((s) => {
          const { fieldSeries, ...metrics } = s.metrics as Metrics
          return { ...metrics, at: +s.at, interval, ...(a.grants.includes('diagnostics') ? { fieldSeries } : {}) }
        })
  const snapshots = a.grants.includes('backup')
    ? await db.antennaSnapshot.findMany({
        where: { nodeId: node.id },
        orderBy: { at: 'desc' },
        take: 50,
        select: { id: true, at: true, actor: true, identity: true, digest: true },
      })
    : []
  return {
    ...common,
    report: undefined,
    unread: undefined,
    failedBackups: undefined,
    diagnostics:
      !hourly && a.grants.includes('diagnostics')
        ? diagnose(history as Metrics[], config.parse(node.config))
        : [],
    device: {
      ...present(node, true),
      fingerprint: a.grants.includes('manage_credentials') ? node.fingerprint : undefined,
    },
    history,
    hourly,
    ...(hourly ? { hourWindow: { from: +first, to: +until } } : {}),
    snapshots,
  }
}

const pair = z.strictObject({ id, revision: z.number().int().positive() })
const native = pair.extend({
  operation: z.enum(['reboot', 'configure', 'firmware', 'restore']),
  recoveryConfirmed: z.literal(true),
  snapshot: id,
  mac: id,
})
const incident = z.strictObject({ id, event: id, assign: id.optional() })
const comparison = z.strictObject({ id, left: id, right: id })
const schedule = pair.extend({ from: z.iso.datetime(), to: z.iso.datetime() })
const backupView = z.strictObject({ id, snapshot: id })
export async function execute(db: Db, a: Access, action: string, data: unknown) {
  const actor = a.scope.userId,
    where = { ...allow(a), state: { not: 'ARCHIVED' } }
  if (action === 'subscribe') return subscribe(db, a.scope, data)
  if (action === 'management') return saveManagement(db, a, data)
  if (action === 'discover') {
    allow(a, 'create', 'manage_credentials', 'monitor')
    const v = registration.parse(data),
      c = v.config
    ensure(
      a.scope.isGlobal ||
        (a.scope.allowedRouterIds?.includes(v.routerId) &&
          (!a.scope.allowedAreaId || a.scope.allowedAreaId === v.areaId)),
    )
    const defaults = config.parse({ site: c.site })
    if (
      !c.alerts ||
      JSON.stringify(c.limits) !== JSON.stringify(limits.parse({})) ||
      c.poll !== defaults.poll ||
      c.reach !== defaults.reach
    )
      allow(a, 'manage_alerts')
    if (c.backup !== 'off') allow(a, 'backup', 'schedule')
    if (c.countTraffic) allow(a, 'configure')
    validateCredentials(c, v.credentials)
    const local = process.env.ANTENNA_MANAGEMENT_NETWORKS === undefined
      ? await db.appFlag.findUnique({ where: { key: managementKey(v.routerId) } }) : null
    const address = await resolveHost(v.host, v.routerId, c, managementRules(v.routerId, local?.value))
    return db.$transaction(async (tx) => {
      await guard(tx, { ...v, address }, c)
      if (!a.scope.isGlobal && !a.scope.allowedAreaId)
        ensure(
          await tx.pppoeArea.findFirst({
            where: {
              id: v.areaId,
              OR: [
                { networkDevices: { some: { routerId: v.routerId } } },
                { users: { some: { routerId: v.routerId } } },
              ],
            },
            select: { id: true },
          }),
        )
      // Require explicit approval and the same area even for replacement.
      // Keep old identity, history and encrypted snapshots on the original node.
      if (v.replaceArchived) {
        allow(a, 'delete')
        const archived = await tx.antennaNode.findMany({
          where: {
            routerId: v.routerId,
            areaId: v.areaId,
            state: 'ARCHIVED',
            OR: [{ address }, { fingerprint: v.fingerprint }],
          },
          select: { id: true, address: true },
        })
        ensure(archived.length === 1, 'حدّد سجلًا مؤرشفًا واحدًا بالعنوان أو البصمة', 409)
        const old = archived[0]
        const released = await tx.antennaNode.updateMany({
          where: { id: old.id, state: 'ARCHIVED', address: old.address },
          data: {
            address: '~' + digest(old.id).slice(0, 14),
            fingerprint: '~' + digest(old.id).slice(0, 49),
            mac: null,
          },
        })
        ensure(released.count === 1, 'تغير السجل المؤرشف', 409)
        await audit(tx, old.id, actor, 'RELEASE_ADDRESS', { address: old.address })
      }
      const nodeId = randomUUID()
      await tx.antennaNode.create({
        data: {
          id: nodeId,
          address,
          routerId: v.routerId,
          areaId: v.areaId,
          name: v.name,
          fingerprint: v.fingerprint,
          config: json(c),
          vault: bind(nodeId, v.credentials),
          request: 'probe',
          requestedBy: actor,
        },
      })
      if (c.countTraffic) await assignPath(tx, nodeId, v.routerId, c)
      await audit(tx, nodeId, actor, 'DISCOVER', { replacement: !!v.replaceArchived })
      return { id: nodeId }
    })
  }
  return db.$transaction(async (tx) => {
    const nodeId = z.object({ id }).parse(data).id
    const n = await tx.antennaNode.findFirst({ where: { ...where, id: nodeId } })
    ensure(n, 'الجهاز غير متاح', 404)
    if (action === 'ack') {
      allow(a, 'manage_alerts')
      const v = incident.parse(data)
      if (v.assign) {
        const user = await tx.adminUser.findUnique({
          where: { id: v.assign },
          select: {
            id: true,
            isActive: true,
            role: true,
            areaId: true,
            collectorRouterIds: true,
            username: true,
          },
        })
        ensure(user?.isActive)
        const allowed = scopeFilter(buildOperatorScope(user))
        ensure(await tx.antennaNode.count({ where: { id: n.id, ...allowed } }))
      }
      const done = await tx.antennaEvent.updateMany({
        where: { id: v.event, nodeId: n.id, kind: 'ALERT', resolved: null },
        data: { ackBy: actor, assigned: v.assign },
      })
      ensure(done.count, 'تم إغلاق الحادثة', 409)
      await audit(tx, n.id, actor, v.assign ? 'ASSIGN' : 'ACK', { event: v.event })
      return { id: n.id }
    }
    if (action === 'compare' || action === 'verify' || action === 'compatible' || action === 'download') {
      allow(a, 'backup')
      if (action === 'compatible') allow(a, 'restore')
      const load = async (key: string) => {
        const record = await tx.antennaSnapshot.findFirst({ where: { id: key, nodeId: n.id } })
        ensure(record && n.identity, 'النسخة غير متاحة', 404)
        const body = snapshotBody(n.id, record, n.identity as unknown as Identity, action === 'compatible' ? 'compatible' : 'archive')
        return { body, record }
      }
      if (action === 'download') {
        allow(a, 'manage_credentials')
        const v = backupView.parse(data)
        const { record } = await load(v.snapshot)
        await audit(tx, n.id, actor, 'DOWNLOAD', { snapshot: v.snapshot })
        const { id, nodeId, at, identity, digest, vault } = record
        return {
          id: n.id,
          archive: { format: 'hadramout-antenna-v1', id, nodeId, at, identity, digest, vault },
        }
      }
      if (action === 'verify' || action === 'compatible') {
        const v = backupView.parse(data)
        await load(v.snapshot)
        await audit(tx, n.id, actor, action.toUpperCase(), { snapshot: v.snapshot })
        return { id: n.id, verified: true }
      }
      const v = comparison.parse(data)
      const diff = changedKeys((await load(v.left)).body, (await load(v.right)).body)
      await audit(tx, n.id, actor, 'COMPARE')
      return { id: n.id, changed: diff }
    }
    const revision = z.object({ revision: z.number().int().positive() }).parse(data).revision
    const c = config.parse(n.config)
    let change: Prisma.antennaNodeUpdateManyMutationInput = {}
    const now = new Date()
    if (action === 'native') {
      // The server never logs into the web UI, supplies a secret, or sends a write.
      const v = native.parse(data)
      allow(a, 'monitor', 'backup', v.operation)
      ensure(n.revision === revision && !n.request && n.state === 'ONLINE', 'حدّث حالة الجهاز أولًا', 409)
      await guard(tx, n, c)
      const last = n.latest as Last | null
      const identity = n.identity as unknown as Identity | null
      ensure(n.mac === v.mac && identity?.mac === n.mac && identity?.build && last?.ssh &&
        n.lastSeen && +n.lastSeen <= +now && +now - +n.lastSeen <= Math.min(180000, c.poll * 3000),
        'يلزم فحص SSH حديث يطابق الجهاز والإصدار ورقم البناء', 409)
      ensure(c.https && last.verifiedWebPort === c.httpsPort, 'افحص شهادة HTTPS والمنفذ ثم أعد القراءة', 409)
      const copy = await tx.antennaSnapshot.findFirst({
        where: { nodeId: n.id }, orderBy: { at: 'desc' },
      })
      ensure(copy && copy.id === v.snapshot && +copy.at <= +now && +now - +copy.at <= 900000,
        'أنشئ نسخة احتياطية حديثة خلال آخر 15 دقيقة', 409)
      snapshotBody(n.id, copy, identity)
      await audit(tx, n.id, actor, 'NATIVE_PREPARE', { operation: v.operation, revision, snapshot: copy.id })
      return { id: n.id, url: new URL('https://' + n.address + ':' + c.httpsPort).href }
    }
    if (action === 'edit') {
      allow(a, 'update')
      const v = edit.parse(data)
      const secret = !!(v.credentials || v.fingerprint)
      if (secret) ensure(!n.request, 'انتظر انتهاء الطلب الحالي قبل تغيير الاعتماد', 409)
      if (JSON.stringify(alertPolicy(c)) !== JSON.stringify(alertPolicy(v.config))) {
        allow(a, 'manage_alerts')
        await audit(tx, n.id, actor, 'ALERT_POLICY', { before: alertPolicy(c), after: alertPolicy(v.config) })
      }
      if (
        secret ||
        ['port', 'https', 'httpsPort', 'snmp', 'snmpPort', 'ifIndex'].some(
          (key) => c[key as keyof Settings] !== v.config[key as keyof Settings],
        )
      )
        allow(a, 'manage_credentials')
      if (v.config.backup !== c.backup || v.config.retain !== c.retain) allow(a, 'schedule', 'backup')
      const pathChanged = v.config.trafficGroup !== c.trafficGroup || v.config.countTraffic !== c.countTraffic
      if (pathChanged) {
        allow(a, 'configure')
        await assignPath(tx, n.id, n.routerId, v.config)
      }
      ensure(
        !v.fingerprint || v.fingerprint === n.fingerprint || v.credentials,
        'أعد إدخال الاعتماد عند تغيير بصمة الثقة',
        400,
      )
      await guard(tx, n, v.config)
      validateCredentials(v.config, v.credentials ?? keys(n))
      change = {
        config: json(v.config),
        ...(pathChanged
          ? {
              counters: json({ ...((n.counters ?? {}) as object), wireless: null }),
              latest: json({ ...((n.latest ?? {}) as object), txMbps: null, rxMbps: null }),
            }
          : {}),
        name: v.name,
        ...(v.credentials ? { vault: bind(n.id, v.credentials) } : {}),
        fingerprint: v.fingerprint,
        ...(secret ? { state: 'PENDING', nextCheck: now, request: 'probe', requestedBy: actor } : {}),
      }
      if (n.state === 'BLOCKED' && (n.latest as Last | null)?.issue === 'POLICY' && !secret) {
        allow(a, 'monitor')
        change = { ...change, state: 'PENDING', nextCheck: now, request: 'probe', requestedBy: actor }
      }
      if (secret) allow(a, 'monitor')
    } else if (action === 'schedule') {
      allow(a, 'schedule')
      const v = schedule.parse(data),
        start = new Date(v.from),
        end = new Date(v.to)
      ensure(+end > +start && end > now && +end - +start <= 7 * 86400000, 'فترة صيانة غير صالحة', 400)
      change = { maintenanceFrom: start, maintenanceTo: end }
    } else {
      pair.parse(data)
      if (action === 'cancel') {
        allow(a, 'schedule')
        change = { maintenanceFrom: null, maintenanceTo: null }
      } else if (action === 'archive') {
        allow(a, 'delete')
        ensure(n.request !== 'backup', 'انتظر انتهاء النسخ قبل الأرشفة', 409)
        await tx.antennaEvent.deleteMany({ where: { nodeId: n.id, kind: 'PATH' } })
        change = { state: 'ARCHIVED', vault: '', request: null, requestedBy: null }
        await tx.antennaEvent.updateMany({
          where: { nodeId: n.id, kind: 'ALERT', activeKey: { not: null } },
          data: { activeKey: null, resolved: now, notified: now },
        })
      } else if (['probe', 'align', 'backup'].includes(action)) {
        allow(a, 'monitor')
        ensure(n.state !== 'BLOCKED', 'صحّح الاعتماد أو الهوية قبل إعادة الفحص', 409)
        if (action === 'backup') {
          allow(a, 'backup')
          ensure(n.mac, 'يلزم اكتشاف الهوية أولاً', 409)
        }
        if (action === 'align') {
          allow(a, 'diagnostics')
          ensure(n.mac && alignmentAvailable(), 'تحقّق من هوية الجهاز وسياسة المحاذاة أولًا', 409)
        }
        ensure(!n.request && (!n.lastSeen || +now - +n.lastSeen >= 2000), 'يوجد طلب أو قياس حديث', 409)
        change = {
          request: action,
          requestedBy: actor,
          nextCheck: now,
          ...(action === 'align' ? { fastUntil: new Date(+now + 90000) } : {}),
        }
      } else throw new Denied('عملية غير مدعومة أو لم تُختبر ميدانيًا')
    }
    const result = await tx.antennaNode.updateMany({
      where: { ...where, id: nodeId, revision, OR: [{ lease: null }, { leaseUntil: { lt: now } }] },
      data: { ...change, revision: { increment: 1 }, lease: null, leaseUntil: null },
    })
    ensure(result.count, 'الجهاز مشغول أو تغيّر السجل، أعد تحميل البيانات', 409)
    await audit(tx, n.id, actor, action.toUpperCase(), { revision })
    return { id: n.id }
  })
}
