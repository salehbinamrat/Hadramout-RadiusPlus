import { Prisma } from '@prisma/client'
import type { Db } from './store.ts'

// Count one designated counter per path and hour. If the choice changes inside
// an hour, omit that bucket rather than assigning old traffic to the new path.
export async function fleetHistory(
  db: Db,
  network: Prisma.Sql,
  area: Prisma.Sql,
  where: Prisma.antennaNodeWhereInput,
  days: number,
) {
  const end = Date.now(),
    start = new Date(Math.floor(end / 3600000) * 3600000 - (days * 24 - 1) * 3600000)
  const points = await db.$queryRaw<
    Array<{
      stamp: string
      rx: number | null
      tx: number | null
      valid: number
      attempts: number
      ambiguous: number
    }>
  >(Prisma.sql`
 SELECT DATE_FORMAT(bucket,'%Y-%m-%dT%H:00:00Z') AS stamp,
 SUM(IF(members=1 AND seconds>0 AND designated,rxBytes,NULL)) AS rx,
 SUM(IF(members=1 AND seconds>0 AND designated,txBytes,NULL)) AS tx,
 SUM(successful) AS valid, SUM(samples) AS attempts,
 SUM(IF(members>1 AND designated,1,0)) AS ambiguous
 FROM (
 SELECT h.at AS bucket,n.routerId,JSON_VALUE(h.summary,'$.trafficGroup') AS designatedPath,
 JSON_VALUE(h.summary,'$.trafficGroup') IS NOT NULL AS designated,COUNT(*) AS members,
 SUM(JSON_VALUE(h.summary,'$.valid')+0) AS successful,
 SUM(JSON_VALUE(h.summary,'$.samples')+0) AS samples,
 SUM(JSON_VALUE(h.summary,'$.seconds')+0) AS seconds,
 SUM(JSON_VALUE(h.summary,'$.rxBytes')+0) AS rxBytes,
 SUM(JSON_VALUE(h.summary,'$.txBytes')+0) AS txBytes
 FROM antenna_hours h JOIN antenna_nodes n ON h.nodeId=n.id
 WHERE n.state<>'ARCHIVED' AND h.at>=${start} AND h.at<=${new Date(end)} ${network} ${area}
 GROUP BY h.at,n.routerId,designatedPath,designated
 ) agg GROUP BY bucket ORDER BY bucket`)
  const outages = await db.antennaEvent.findMany({
    where: {
      node: where,
      kind: 'ALERT',
      code: 'UNREACHABLE',
      at: { lte: new Date(end) },
      OR: [{ resolved: null }, { resolved: { gt: start } }],
    },
    select: { at: true, resolved: true, node: { select: { id: true, name: true } } },
    orderBy: { at: 'desc' },
    take: 5001,
  })
  const totals = new Map<string, { id: string; name: string; count: number; seconds: number }>()
  for (const row of outages.slice(0, 5000)) {
    const entry = totals.get(row.node.id) ?? { ...row.node, count: 0, seconds: 0 }
    entry.count++
    entry.seconds += ((row.resolved?.getTime() ?? end) - Math.max(+row.at, +start)) / 1000
    totals.set(row.node.id, entry)
  }
  return {
    start,
    end,
    partial: outages.length > 5000,
    outages: [...totals.values()].sort((a, b) => b.count - a.count),
    series: points.map((p) => ({
      at: Date.parse(p.stamp),
      rx: p.rx == null ? null : Number(p.rx),
      tx: p.tx == null ? null : Number(p.tx),
      valid: Number(p.valid),
      attempts: Number(p.attempts),
      ambiguous: Number(p.ambiguous),
    })),
  }
}
