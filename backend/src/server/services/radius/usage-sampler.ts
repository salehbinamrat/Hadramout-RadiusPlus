import { createHash } from 'node:crypto';
import type Redis from 'ioredis';
import { prisma } from '@/server/db/client';
import { getRedisClient } from '@/server/cache/redis';
import { onlineRouterSelect, subscriberRouterEvidence } from './access-policy';
import { adenDay, counterDelta, type Reading } from './counter-delta';

const root = 'radiusplus:usage:v1';
const daily = (router: string, day: string) => `${root}:day:${day}:${router}`;
type Sample = Reading & { router: string; session: string };

// Each session compare-and-set and its two counter increments are indivisible.
// Never convert byte counters to Lua floats. A failed concurrent writer skips
// its stale interval and the next reading resumes from the accepted baseline.
const apply = `
  if (redis.call('GET',KEYS[1]) or '') ~= ARGV[1] then return 0 end
  if ARGV[3] == 'measured' then
    redis.call('HINCRBY',KEYS[2],'up',ARGV[4])
    redis.call('HINCRBY',KEYS[2],'down',ARGV[5])
  end
  redis.call('HINCRBY',KEYS[2],ARGV[3],1)
  redis.call('EXPIRE',KEYS[2],691200)
  redis.call('SET',KEYS[1],ARGV[2],'EX',1800)
  return 1`;

export async function saveReadings(cache: Redis, rows: Sample[]) {
  if (!rows.length) return 0;
  const keys = rows.map(r => root + ':last:' + createHash('sha256').update(JSON.stringify([r.router,r.session])).digest('hex'));
  const old = await cache.mget(...keys);
  const batch = cache.pipeline();
  rows.forEach(({ router, at, up, down }, i) => {
    const current = { at, up, down };
    const prev: Reading | null = old[i] ? JSON.parse(old[i]!) : null;
    const delta = counterDelta(prev, current);
    if (delta.kind === 'duplicate') return;
    const measured = delta.kind === 'measured';
    batch.eval(apply,2,keys[i],daily(router,measured ? delta.day : adenDay(at)),
      old[i] ?? '',JSON.stringify(current),delta.kind,
      measured ? String(delta.up) : '0',measured ? String(delta.down) : '0');
  });
  const saved = await batch.exec();
  if (!saved || saved.some(([error]) => error)) throw Error('Usage aggregation failed');
  return saved.filter(([,changed]) => changed === 1).length;
}

export async function sampleRadiusUsage() {
  const cache = getRedisClient();
  if (cache && ['connecting', 'connect'].includes(cache.status)) {
    await new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        cache.off('ready', finish);
        resolve();
      };
      const timer = setTimeout(finish, 2500);
      cache.once('ready', finish);
    });
  }
  if (!cache || cache.status !== 'ready') throw Error('Usage cache unavailable');
  const routers = await prisma.router.findMany({ where: { authMode: 'radius', isActive: true }, select: onlineRouterSelect });
  const evidence = await subscriberRouterEvidence(prisma, routers);
  const byNas = new Map<string,string>();
  for (const [id, r] of evidence) for (const ip of r.addresses) byNas.set(ip,id);
  const started = Date.now();
  let cursor = 0n, saved = 0, scanned = 0;
  const since = new Date(started - 900000);
  while (byNas.size) {
    const rows = await prisma.radacct.findMany({
      where: { radacctid: { gt: cursor }, OR: [{ acctstoptime: null }, { acctstoptime: { gte: since } }],
        NOT: [{ acctsessionid: { startsWith: 'mt-sync-' } },{ acctsessionid: { startsWith: 'hs-sync-' } }] },
      orderBy: { radacctid: 'asc' }, take: 500,
      select: { radacctid:true, acctuniqueid:true, acctupdatetime:true, acctstoptime:true, acctstarttime:true,
        nasipaddress:true, acctinputoctets:true, acctoutputoctets:true },
    });
    scanned += rows.length;
    saved += await saveReadings(cache,rows.flatMap(r => {
      const router = byNas.get(r.nasipaddress);
      const at = r.acctstoptime ?? r.acctupdatetime ?? r.acctstarttime;
      if (!router || !at || +at < +since || +at > started || r.acctinputoctets == null || r.acctoutputoctets == null ||
          r.acctinputoctets < 0n || r.acctoutputoctets < 0n) return [];
      return [{ router, at:+at, session: r.acctuniqueid, up:String(r.acctinputoctets), down:String(r.acctoutputoctets) }];
    }));
    if (rows.length < 500) break;
    cursor = rows[rows.length-1].radacctid;
    if (Date.now() - started > 45000) throw Error('Usage sampling deadline exceeded');
  }
  return { scanned, saved };
}

export async function usageSeries(routers: string[], days: string[], cache = getRedisClient()) {
  if (!routers.length || !cache || cache.status !== 'ready') return null;
  const points = days.map(day => ({day, up:0n, down:0n, intervals:0, gaps:0, sources:0}));
  for (let start = 0; start < routers.length; start += 100) {
    const pipeline = cache.pipeline();
    for (const router of routers.slice(start,start+100)) {
      for (const day of days) pipeline.hmget(daily(router,day),'up','down','measured','gap','reset');
    }
    const results = await pipeline.exec();
    if (!results) return null;
    for (const [index,[error,raw]] of results.entries()) {
      if (error) return null;
      const [up,down,n,gap,reset] = raw as (string|null)[];
      const point = points[index % days.length];
      point.gaps += Number(gap) + Number(reset);
      if (!n || up == null || down == null) continue;
      point.intervals += Number(n);
      point.sources++;
      point.up += BigInt(up);
      point.down += BigInt(down);
    }
  }
  return points.map(({up,down,...p}) => ({...p, expectedSources: routers.length,
    uploadBytes: p.intervals ? String(up) : null, downloadBytes: p.intervals ? String(down) : null }));
}
