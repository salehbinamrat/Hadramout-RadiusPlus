// Real scanner and lease code. All database and transport operations stay in this fixture.
import {before,test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const services = new URL('../src/server/services/', import.meta.url);
const doubles = new Set([
  '@/server/db/client', '../db/client', '@/server/auth/tenant-scope', '@/server/crypto/secret-vault',
  '@/lib/voucher-calendar-validity', '@/lib/voucher-creation-mode', './radius/coa.service', './voucher-deletion', './agent-access-request',
]);
const unsupported = () => { throw Error('Unexpected fixture dependency'); };
export let prisma;
export const decideAccessRequest = unsupported, intersectRouterScope = unsupported, decryptSecret = value => value, sendDisconnectRequest = unsupported,
  voucherCalendarDeadlineMs = unsupported, normalizeVoucherCreationMode = unsupported, voucherInputError = unsupported;
const hooks = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.startsWith(services.href)) {
      if (doubles.has(name)) return {shortCircuit:true, url:import.meta.url};
      if (name === './cron-lock.service' || name === './monitoring.service' || name === './radius/verified-disconnect')
        return {shortCircuit:true, url:new URL(name + '.ts', services).href};
      if (name !== 'crypto' && name !== 'node:net') throw Error('Unexpected scanner import ' + name);
    }
    return next(name, context);
  },
});
let scan;
before(async ()=>{
  try { ({disconnectExpiredVoucherSessions: scan} = await import(new URL('voucher-access.ts', services))); }
  finally { hooks.deregister(); }
});

const row = (id, username = 'card') => ({
  username, radacctid:BigInt(id), acctuniqueid:'u'+id, acctsessionid:'s'+id, acctstarttime:new Date(2000),
  nasipaddress:'192.0.2.1', framedipaddress:'192.0.2.2', acctstoptime:null,
});
const router = {id:'r', authMode:'radius', secret:'test', isActive:true};
function fixture(rows) {
  const voucher = {id:'v', code:'card', status:'EXPIRED', routerId:'r', createdAt:new Date(1000),
    updatedAt:new Date(3000), expiresAt:new Date(5000), pausedAt:null};
  const pages = [], stops = [], attempts = [];
  const claims = new Map(), recorded = [];
  let owner;
  const db = prisma = {
    cronLock:{
      deleteMany:async ({where})=>{
        if (owner && where.ownerToken === owner.ownerToken) owner = null;
        return {count:0};
      },
      create:async ({data})=>{if (owner) throw Error('P2002'); owner = data;},
      findUnique:async ({where})=>claims.get(where.jobKey) ?? owner,
      createMany:async ({data:[data],skipDuplicates})=>{
        assert.equal(skipDuplicates,true);
        if (claims.has(data.jobKey)) return {count:0};
        claims.set(data.jobKey,data);
        return {count:1};
      },
      updateMany:async ({where,data})=>{
        const old=claims.get(where.jobKey);
        if (!old || (where.expiresAt ? old.expiresAt > where.expiresAt.lte : old.ownerToken!==where.ownerToken))
          return {count:0};
        Object.assign(old,data);
        return {count:1};
      },
    },
    radiusAttempt:{updateMany:async args=>{recorded.push(args);return {count:1};}},
    radacct:{
      findFirst:async ()=>rows.filter(s=>!s.acctstoptime).at(-1),
      findMany:async ({where, take, orderBy})=>{
        assert.equal(where.acctstoptime, null);
        const live = rows.filter(s=>!s.acctstoptime);
        if (where.radacctid) {
          assert.equal(take, 500);
          assert.equal(orderBy.radacctid, 'asc');
          const {gt, lte} = where.radacctid;
          const page = live.filter(s=>s.radacctid>gt && s.radacctid<=lte).slice(0,take);
          pages.push(page.length);
          return structuredClone(page);
        }
        assert.equal(take, 2);
        return live.filter(s=>s.username===where.username && s.acctsessionid===where.acctsessionid &&
          s.nasipaddress===where.nasipaddress).slice(0,take);
      },
      updateMany:async ({where, data})=>{
        const target = rows.find(s=>Object.entries(where).every(([k,v])=>s[k]===v));
        if (target && data.acctterminatecause==='Admin-Reset' && data.acctstoptime instanceof Date) {
          stops.push(target.acctsessionid);
          Object.assign(target,data);
          return {count:1};
        }
        return {count:0};
      },
    },
    router:{findMany:async ()=>[router]},
    voucherRadiusGrant:{findFirst:async ()=>null},
    pppoeUser:{findUnique:async ()=>null},
    hotspotVoucher:{
      findMany:async ({where})=>{
        assert.equal(where.pausedAt,null);
        assert.equal(where.OR[0].status,'EXPIRED');
        assert.ok(where.OR[1].expiresAt.lte instanceof Date);
        assert.ok(where.code.in.length<=500);
        return where.code.in.includes('card') ? [{...voucher}] : [];
      },
      findFirst:async ({where})=>{
        for (const key of ['id','code','routerId','pausedAt','status','expiresAt','createdAt'])
          assert.equal(where[key],voucher[key]);
        return {code:voucher.code};
      },
    },
  };
  const send = async ({acctSessionId})=>{attempts.push(acctSessionId); return {success:true};};
  return {db, voucher, claims, recorded, pages, stops, attempts, send};
}

test('keyset pages cover every session once, including failed ACKs, and defer new IDs', async ()=>{
  const rows = Array.from({length:1001},(_,i)=>row(i+1, i>=498 && i<540 ? 'card' : 'other'+i));
  const {pages, stops, attempts, send, claims, recorded} = fixture(rows);
  const result = await scan(async args=>{
    await send(args);
    if (args.acctSessionId==='s499') { rows.push(row(1002)); return {success:false}; }
    if (args.acctSessionId==='s500') throw Error('transport unavailable');
    return {success:true};
  });
  assert.deepEqual(pages,[500,500,1]);
  assert.deepEqual(attempts,rows.slice(498,540).map(s=>s.acctsessionid));
  assert.deepEqual(stops,[]);
  assert.equal(result.disconnected,40);
  assert.equal(recorded.length,42);
  assert.deepEqual(recorded[2],{where:{voucherId:'v',routerId:'r',sourceIp:'192.0.2.1',sessionKey:'u501',outcome:'ACCEPT'},data:{disconnectAck:true}});
  assert.equal(recorded[1].data.disconnectAck,false);
  // Only real Stop events close the 40 sessions. The failure cooldown also elapses.
  for (const s of rows.slice(500,540)) s.acctstoptime=new Date();
  for (const claim of claims.values()) claim.expiresAt=new Date(0);
  assert.equal((await scan(send)).disconnected,3);
  assert.deepEqual(attempts.slice(42),['s499','s500','s1002']);
});

test('repeat scans respect both cooldowns without ever manufacturing Stop', async ()=>{
  const {send, attempts, claims, recorded, stops}=fixture([row(1),row(2)]);
  await scan(async args=>{await send(args);return {success:args.acctSessionId==='s1'};});
  assert.equal((await scan(send)).disconnected,1);
  assert.deepEqual(attempts,['s1','s2']);
  assert.equal(recorded.length,2);
  const ack=claims.get('card_dc_1'), failed=claims.get('card_dc_2');
  assert.ok(ack.expiresAt - ack.acquiredAt >= 300000);
  assert.equal(failed.expiresAt - failed.acquiredAt,30000);
  failed.expiresAt=new Date(0);
  assert.equal((await scan(send)).disconnected,2);
  assert.deepEqual(attempts,['s1','s2','s2']);
  assert.deepEqual(stops,[]);
});

test('overlapping scans cannot send twice, and errors release the lease for a retry', async ()=>{
  const {db, send, attempts} = fixture([row(1)]);
  const check = db.hotspotVoucher.findFirst;
  db.hotspotVoucher.findFirst = async ()=>{throw Error('read failed');};
  await assert.rejects(scan(send), /read failed/);
  db.hotspotVoucher.findFirst = check;
  let concurrent;
  await scan(async args=>{concurrent = await scan(send); return send(args);});
  assert.equal(concurrent.disconnected,0);
  assert.deepEqual(attempts,['s1']);
});

test('secondary disconnect requires a grant for this exact voucher, owner and NAS', async ()=>{
  const {db, send, attempts} = fixture([row(1)]);
  db.router.findMany = async ()=>[{...router,id:'extra'}];
  assert.equal((await scan(send)).disconnected,0);
  db.voucherRadiusGrant.findFirst = async ({where})=>{
    assert.deepEqual(where,{voucherId:'v',ownerId:'r',routerId:'extra'});
    return {voucherId:'v'};
  };
  assert.equal((await scan(send)).disconnected,1);
  assert.deepEqual(attempts,['s1']);
});

test('synthetic, old, ambiguous, conflicting, changed or unassigned sessions stay open', async ()=>{
  for (const mutate of [
    (db,s)=>{s.acctsessionid='hs-sync-1';}, (db,s)=>{s.acctsessionid='mt-sync-1';},
    (db,s)=>{s.nasipaddress='999.0.0.1';}, (db,s)=>{s.acctuniqueid='';},
    (db,s)=>{s.acctstarttime=null;}, (db,s)=>{s.acctstarttime=new Date(500);}, (db,s,rows)=>rows.push({...row(2),acctsessionid:s.acctsessionid}),
    db=>{db.router.findMany=async ()=>[router,router];},
    db=>{db.router.findMany=async ()=>[{...router,id:'another'}];},
    db=>{db.router.findMany=async ()=>[{...router,isActive:false}];},
    db=>{db.pppoeUser.findUnique=async ()=>({id:'subscriber'});},
    db=>{db.hotspotVoucher.findFirst=async ()=>null;},
    db=>{db.hotspotVoucher.findFirst=async ()=>({code:'CARD'});},
    (db,s)=>{db.router.findMany=async ()=>{s.acctuniqueid='changed';return [router];};},
    (db,s)=>{db.router.findMany=async ()=>{s.acctstoptime=new Date();return [router];};},
  ]) {
    const rows = [row(1)];
    const {db, attempts, stops, send} = fixture(rows);
    mutate(db, rows[0], rows);
    assert.equal((await scan(send)).disconnected,0);
    assert.deepEqual({attempts,stops},{attempts:[],stops:[]});
  }
});

test('expiry promotion is conditional, rechecks PPPoE ownership, and skips a lost update', async ()=>{
  for (const outcome of ['stale','collision','expired']) {
    const {db, voucher, send, attempts} = fixture([row(1),row(2)]);
    voucher.status = 'USED';
    let writes = 0;
    db.hotspotVoucher.updateMany = async ({where, data})=>{
      writes++;
      assert.equal(where.updatedAt,voucher.updatedAt);
      assert.equal(where.pausedAt,null);
      assert.ok(where.expiresAt.lte >= voucher.expiresAt);
      if (outcome==='stale') return {count:0};
      Object.assign(voucher,data);
      if (outcome==='collision') db.pppoeUser.findUnique=async ()=>({id:'late'});
      return {count:1};
    };
    await scan(send);
    assert.equal(writes,1);
    assert.deepEqual(attempts,outcome==='expired'?['s1','s2']:[]);
  }
});

test('a failed lease renewal aborts before the next send', async t=>{
  const {db, send, attempts, stops} = fixture([row(1)]);
  const now = Date.now();
  let elapsed = 0;
  t.mock.method(Date,'now',()=>now+elapsed);
  const check = db.hotspotVoucher.findFirst;
  db.hotspotVoucher.findFirst = async args=>{elapsed=50_000;return check(args);};
  db.cronLock.updateMany = async ()=>({count:0});
  await assert.rejects(scan(send), /lock lost/);
  assert.deepEqual({attempts,stops},{attempts:[],stops:[]});
});
