import { randomUUID } from 'node:crypto'
import type { antennaNode, Prisma } from '@prisma/client'
import { storedConfig as config, enabled, type Settings } from './policy.ts'
import { rate, stationMeasurements, type Counter } from './telemetry.ts'
import {
  continuity,
  evaluate,
  addHour,
  type Continuity,
  type Metrics,
  type Hour,
  type Condition,
} from './analysis.ts'
import {
  type Db,
  type Tx,
  type ReadCredentials,
  json,
  audit,
  digest,
  guard,
  keys,
  saveSnapshot,
  withWorkerCredentials,
} from './store.ts'
import { ssh, snmp, ping, httpsStatus } from './transport.ts'

export type Raw = Awaited<ReturnType<typeof ssh>>
type Collector = { ssh: typeof ssh; snmp: typeof snmp; ping: typeof ping; httpsStatus: typeof httpsStatus }
export type Last = Metrics & { stations?: Raw['clients']; capabilities?: Raw['capabilities'] }
type Track = Continuity & {
  wireless?: Counter | null
  lan?: Counter | null
  errors?: number
  stationBaseline?: number
  backupDue?: number
}
const fatal = ['AUTH', 'FINGERPRINT', 'IDENTITY', 'UNSUPPORTED', 'POLICY']
const nowOrEarlier = (d: Date | null, at: Date) => d !== null && +d <= +at
export function maintaining(n: Pick<antennaNode, 'maintenanceFrom' | 'maintenanceTo'>, at: Date) {
  return nowOrEarlier(n.maintenanceFrom, at) && n.maintenanceTo !== null && +n.maintenanceTo > +at
}
export async function events(
  tx: Tx,
  n: antennaNode,
  rules: Record<string, Condition>,
  at: Date,
  notify: boolean,
) {
  const open = await tx.antennaEvent.findMany({
    where: { nodeId: n.id, kind: 'ALERT', resolved: null },
    select: { code: true, id: true },
  })
  const active = new Map(open.map((v) => [v.code, v.id]))
  for (const [code, condition] of Object.entries(rules)) {
    if (condition === undefined || condition === active.has(code)) continue
    if (condition) {
      await tx.antennaEvent.create({
        data: {
          nodeId: n.id,
          code,
          kind: 'ALERT',
          activeKey: n.id + ':' + code,
          at,
          context: { due: 0 },
        },
      })
    } else {
      await tx.antennaEvent.update({
        where: { id: active.get(code)! },
        data: { resolved: at, activeKey: null },
      })
      await tx.antennaEvent.create({
        data: {
          nodeId: n.id,
          code,
          kind: 'RECOVERY',
          at,
          context: { due: 0, parent: active.get(code)!, muted: !notify },
        },
      })
    }
  }
}
export function backupWanted(c: Settings, previous: Track, now: number, request: string | null) {
  return request === 'backup' || (c.backup !== 'off' && (previous.backupDue ?? 0) <= now)
}
const io = { ssh, snmp, ping, httpsStatus }
export async function sample(
  db: Db,
  n: antennaNode,
  transport: Collector = io,
  readCredentials: ReadCredentials = keys,
) {
  const c = config.parse(n.config),
    previous = (n.latest ?? {}) as Last,
    t = (n.counters ?? {}) as Track
  const start = Date.now()
  const fast = process.env.ANTENNA_FAST_LAB === 'yes' && (n.fastUntil?.getTime() ?? 0) > start && !t.errors
  const confirm = c.ping && (t.failures ?? 0) === c.limits.down - 1
  const pull = !!n.request || fast || !t.nextPoll || start >= t.nextPoll || confirm
  let radio: Raw | null = null,
    issue: string | null = null
  let probe: Awaited<ReturnType<typeof ping>> | null = null
  let indexMissing = false
  let web: boolean | null = null,
    sn: Awaited<ReturnType<typeof snmp>> | null = null
  const backup = backupWanted(c, t, start, n.request)
  try {
    await guard(db, n, c)
    const reach = c.ping ? transport.ping(n.address).catch(() => null) : Promise.resolve(null)
    if (pull) {
      const target = {
        address: n.address,
        fingerprint: n.fingerprint,
        credentials: await readCredentials(n),
        config: c,
      }
      try {
        radio = await transport.ssh(target, backup, n.mac)
      } catch (e) {
        const code = (e as Error).message
        issue = [...fatal, 'SSH', 'STATUS', 'TIMEOUT'].includes(code) ? code : 'SSH'
      }
      // A changed key or rejected identity must never trigger fallback authentication.
      if (radio && !fast) {
        const https = c.https
          ? transport.httpsStatus(n.address, c.httpsPort).then(
              () => true,
              () => false,
            )
          : null
        if (c.snmp !== 'off' && c.ifIndex > 255) indexMissing = true
        else if (c.snmp !== 'off')
          sn = await transport.snmp(target).catch((e) => {
            indexMissing = e?.message === 'SNMP_INDEX'
            return null
          })
        web = await https
      }
    }
    probe = await reach
  } catch {
    issue = 'POLICY'
  }
  const at = new Date(),
    ts = +at
  const stop = !!issue && fatal.includes(issue)
  const lan = rate(t.lan, radio?.lan, c.poll * 3)
  const measurementAt = radio?.wireless?.at ?? ts
  const m: Last = {
    at: measurementAt,
    collectedAt: ts,
    reach: probe?.ok ?? null,
    latency: probe?.latency ?? null,
  }
  if (pull) {
    // Keep raw observations tied to the exact device, build, operating mode
    // and link. Older samples without this evidence cannot enter a field run.
    if (radio?.identity.build && radio.radio.mode && c.link !== 'unknown') {
      m.fieldSeries = digest(JSON.stringify([n.id, radio.identity, radio.radio.mode, c.link])).slice(0, 32)
      m.fieldLink = c.link
      m.radioAt = radio.radioAt
    }
    Object.assign(m, radio?.radio ?? {}, rate(t.wireless, radio?.wireless, c.poll * 3), {
      ssh: !!radio,
      issue,
      lanRxMbps: lan.rxMbps,
      lanTxMbps: lan.txMbps,
      stations: stationMeasurements(previous.stations, radio?.clients ?? null, c.poll * 3),
      capabilities: radio?.capabilities ?? previous.capabilities,
      ...(radio?.wireless ? { counterAt: measurementAt, counterInterface: radio.wireless.iface } : {}),
      ...(c.snmp !== 'off' && radio && !fast ? { snmpIndexMissing: indexMissing } : {}),
      snmp: c.snmp !== 'off' && radio && !fast && !indexMissing ? !!sn : null,
      snmpSignal: sn?.signal ?? null,
      snmpNoise: sn?.noise ?? null,
      https: web,
    })
  }
  if (m.seconds != null && t.wireless) m.counterStart = t.wireless.at
  const d = continuity(t, m, previous, c, ts)
  m.loss = d.loss
  if (m.uptime != null) m.restarts = d.boots.length
  const errors = pull ? (radio ? 0 : (t.errors ?? 0) + 1) : (t.errors ?? 0)
  const interval =
    fast && radio && process.env.ANTENNA_FAST_LAB === 'yes'
      ? 2
      : Math.min(Math.max(c.poll, 900), c.poll * 2 ** Math.min(errors, 4))
  const nextPoll = pull ? ts + interval * 1000 : t.nextPoll!
  const nextCheck = new Date(
    stop ? ts + 86400000 : Math.min(nextPoll, c.ping ? ts + c.reach * 1000 : Infinity),
  )
  const tracking: Track = {
    ...t,
    ...d,
    errors,
    nextPoll,
    ...(pull ? { wireless: radio?.wireless ?? null, lan: radio?.lan ?? null, lastPoll: ts } : {}),
  }
  const observed = radio
  await db.$transaction(
    async (tx) => {
      // Fence the result against lease expiry, concurrent edits and deregistration.
      const claimed = await tx.antennaNode.updateMany({
        where: { id: n.id, revision: n.revision, lease: n.lease, leaseUntil: { gt: at } },
        data: { lease: null, leaseUntil: null, nextCheck },
      })
      if (!claimed.count) return
      // An echo timeout cannot open an outage on its own, including during SSH backoff.
      const rules: Record<string, Condition> = {
        UNREACHABLE: d.unreachable === true && !pull ? undefined : d.unreachable,
      }
      if (pull || stop) {
        for (const k of [...fatal, 'SSH', 'STATUS', 'TIMEOUT']) rules[k] = issue === k
        rules.NO_DATA = !!observed && m.signal == null && !observed.wireless
      }
      if (observed && backup) {
        const body = observed.snapshot
        if (body && body.split('\n').filter((v) => /^[\w.-]+=/.test(v)).length >= 2 && !body.includes('\0')) {
          const changed = await saveSnapshot(
            tx,
            n.id,
            n.requestedBy ?? 'worker',
            observed.identity,
            body,
            c.retain,
          )
          m.backupFailed = false
          if (changed)
            await tx.antennaEvent.create({
              data: {
                nodeId: n.id,
                code: 'CONFIG',
                kind: 'CHANGE',
                at,
                context: { due: 0, muted: !c.alerts || maintaining(n, at) },
              },
            })
          const next = new Date(ts)
          if (c.backup === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1)
          else next.setUTCDate(next.getUTCDate() + (c.backup === 'weekly' ? 7 : 1))
          tracking.backupDue = +next
        } else {
          m.backupFailed = true
          tracking.backupDue = ts + 3600000
          await audit(tx, n.id, n.requestedBy ?? 'worker', 'BACKUP_FAILED')
        }
      } else if (pull && backup && !observed) {
        m.backupFailed = true
        tracking.backupDue = ts + 3600000
      }
      Object.assign(rules, evaluate(m, previous, c))
      if (m.count != null) {
        if (rules.STATIONS && previous.count != null && !tracking.stationBaseline)
          tracking.stationBaseline = previous.count
        if (tracking.stationBaseline) {
          rules.STATIONS = m.count <= tracking.stationBaseline / 2
          if (!rules.STATIONS) delete tracking.stationBaseline
        }
      }
      if (n.request)
        await audit(
          tx,
          n.id,
          n.requestedBy ?? 'worker',
          issue ?? (m.backupFailed ? 'BACKUP_FAILED' : 'READ_OK'),
          { request: n.request },
        )
      const last = pull
        ? m
        : { ...previous, reach: m.reach, latency: m.latency, loss: m.loss, ...(issue ? { issue } : {}) }
      const state = stop
        ? 'BLOCKED'
        : rules.UNREACHABLE === true
          ? 'UNREACHABLE'
          : n.state === 'UNREACHABLE' && d.unreachable !== false
            ? 'UNREACHABLE'
            : n.state === 'UNREACHABLE' && !pull
              ? previous.ssh
                ? 'ONLINE'
                : 'DEGRADED'
              : pull
                ? observed
                  ? 'ONLINE'
                  : 'DEGRADED'
                : n.state
      await tx.antennaNode.update({
        where: { id: n.id },
        data: {
          state,
          counters: json(tracking),
          latest: json(last),
          request: null,
          requestedBy: null,
          ...(observed
            ? { mac: observed.identity.mac, identity: json(observed.identity), lastSeen: at }
            : {}),
          ...(m.backupFailed === false ? { lastBackup: at } : {}),
        },
      })
      await events(tx, n, rules, at, c.alerts && !maintaining(n, at))
      if (!pull) return
      const { stations: unused, ...metrics } = m
      await tx.antennaSample.create({
        data: { nodeId: n.id, at: new Date(measurementAt), metrics: json(metrics) },
      })
      const key = { nodeId: n.id, at: new Date(measurementAt - (measurementAt % 3600000)) }
      const prev = await tx.antennaHour.findUnique({ where: { nodeId_at: key } })
      const summary = json(
        addHour(prev?.summary as unknown as Hour | undefined, m, c.countTraffic ? c.trafficGroup : null),
      )
      await tx.antennaHour.upsert({
        where: { nodeId_at: key },
        create: { ...key, summary },
        update: { summary },
      })
    },
    { timeout: 10000 },
  )
}

const active: Prisma.antennaNodeWhereInput = { state: { notIn: ['ARCHIVED', 'BLOCKED'] } }
export async function tick(db: Db, concurrency = 4, transport: Collector = io) {
  if (!enabled()) return 0
  const at = new Date(),
    due = { ...active, nextCheck: { lte: at }, OR: [{ leaseUntil: null }, { leaseUntil: { lt: at } }] }
  const rows = await db.antennaNode.findMany({
    where: due,
    orderBy: [{ nextCheck: 'asc' }, { id: 'asc' }],
    take: Math.max(1, Math.min(concurrency, 8)),
    select: { id: true, revision: true },
  })
  const results = await withWorkerCredentials((readCredentials) => {
    return Promise.allSettled(
      rows.map(async (row) => {
        const lease = randomUUID()
        const claim = await db.antennaNode.updateMany({
          where: { ...due, ...row },
          data: { lease, leaseUntil: new Date(+at + 60000) },
        })
        if (!claim.count) return false
        const n = await db.antennaNode.findFirstOrThrow({ where: { id: row.id, lease } })
        try {
          await sample(db, n, transport, readCredentials)
        } catch (e) {
          const duplicate = (e as { code?: string }).code === 'P2002'
          await db.antennaNode.updateMany({
            where: { id: row.id, lease },
            data: {
              lease: null,
              leaseUntil: null,
              nextCheck: new Date(Date.now() + 60000),
              ...(duplicate ? { state: 'BLOCKED', request: null, latest: json({ issue: 'DUPLICATE' }) } : {}),
            },
          })
          throw Error('COLLECT')
        }
        return true
      }),
    )
  })
  if (results.some((r) => r.status === 'rejected'))
    console.warn('[antennas] collection failed; retry is bounded')
  return results.filter((r) => r.status === 'fulfilled' && r.value).length
}
export async function prune(db: Db, now = Date.now()) {
  const before = (days: number) => ({ lt: new Date(now - days * 86400000) })
  const samples = await db.antennaSample.findMany({
    where: { at: before(2) },
    select: { id: true },
    take: 5000,
  })
  if (samples.length) await db.antennaSample.deleteMany({ where: { id: { in: samples.map((s) => s.id) } } })
  await db.antennaHour.deleteMany({ where: { at: before(120) } })
  await db.antennaEvent.deleteMany({
    where: {
      at: before(180),
      OR: [{ kind: { in: ['RECOVERY', 'SYSLOG', 'CHANGE'] } }, { kind: 'ALERT', resolved: { not: null } }],
    },
  })
}
