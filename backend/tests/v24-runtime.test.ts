import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { encode } from 'next-auth/jwt';
import { proxy } from '../../frontend/src/proxy';
import { evaluateVoucherAuthorization } from '../src/lib/radius-quota';
import { radiusTargets } from '../src/server/services/radius/target';
import { recapRange } from '../src/server/finance/voucher-recap';
import { endOfCompanyDay } from '../src/server/services/billing/invoice-schedule';

test('V24 NextAuth proxy handles guest, valid test session, public pages and both cookie names',async()=>{
  const prev=process.env.NEXTAUTH_SECRET, origin=process.env.NEXTAUTH_URL;
  const secret=randomBytes(32).toString('hex');
  process.env.NEXTAUTH_SECRET=secret;
  try {
    for (const secure of [false,true]) {
      const url=(secure?'https':'http')+'://example.invalid';
      process.env.NEXTAUTH_URL=url;
      const guest=await proxy(new NextRequest(url+'/admin/dashboard'));
      assert.equal(guest.status,307);
      const dest=new URL(guest.headers.get('location')!);
      assert.equal(dest.pathname,'/admin/login');
      assert.equal(dest.searchParams.get('callbackUrl'),'/admin/dashboard');
      for(const path of ['/admin/login','/agent/dashboard','/api/health']) {
        assert.equal((await proxy(new NextRequest(url+path))).status,200);
      }
      const value=await encode({secret,token:{id:'unit-test-only',username:'test-only',role:'ADMIN'},maxAge:60});
      const cookie=(secure?'__Secure-':'')+'next-auth.session-token='+value;
      const valid=await proxy(new NextRequest(url+'/admin/dashboard',{headers:{cookie}}));
      assert.equal(valid.headers.get('x-middleware-next'),'1');
    }
  } finally {
    if(prev===undefined) delete process.env.NEXTAUTH_SECRET; else process.env.NEXTAUTH_SECRET=prev;
    if(origin===undefined) delete process.env.NEXTAUTH_URL; else process.env.NEXTAUTH_URL=origin;
  }
});
test('V24 local routers are excluded and duplicate NAS addresses are not selected',()=>{
  const base={id:'r1',authMode:'radius',nasname:'192.0.2.1',ipAddress:'192.0.2.2'};
  const targets=radiusTargets([base,{...base,id:'r2',nasname:'192.0.2.3'},{...base,id:'r3',authMode:'local',nasname:'192.0.2.4'}]);
  assert.deepEqual([...targets.keys()],['192.0.2.1','192.0.2.3']);
});
test('V24 credential policy and session quota use the same accounting identity',()=>{
  const sample={sessionKey:'s1',inputOctets:4294967333n,outputOctets:300n,sessionTimeSeconds:120};
  for(const [voucherType,password] of [['same','TEST'],['different','TEST2'],['username_only','']]){
    const out=evaluateVoucherAuthorization({code:'TEST',voucherType,password,status:'ACTIVE',now:new Date(),
      usageQuotaBytes:5000000000n,isLimitedQuotaProfile:true,usageDurationSeconds:180,
      sessions:[sample,sample,{...sample,inputOctets:2n,sessionTimeSeconds:1}]});
    assert.equal(out.allowed,true);
    assert.equal(out.password,password);
    assert.equal(out.remainingDurationSeconds,60);
    assert.equal(out.remainingBytes,5000000000n-4294967333n-300n);
  }
});
test('V24 daily report and subscription agree on the end of day in Aden',()=>{
  const range=recapRange(new URLSearchParams('date=2026-12-31'));
  assert.ok(range);
  assert.equal(range.start.toISOString(),'2026-12-30T21:00:00.000Z');
  assert.equal(range.end.getTime()-1,endOfCompanyDay({year:2026,month:12,day:31}).getTime());
  assert.equal(recapRange(new URLSearchParams('date=2026-02-29')),false);
  assert.equal(recapRange(new URLSearchParams('month=2026-12&date=2026-12-02')),false);
});

test('Aden day for voucher orders is usable offline without scheduling database refresh', async t => {
  const previous=process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  t.after(()=>{ if (previous!==undefined) process.env.DATABASE_URL=previous; });
  const { formatWIB, refreshTimezoneFromDB }=await import('../src/lib/timezone');
  assert.equal(await refreshTimezoneFromDB(),'Asia/Aden');
  assert.equal(formatWIB('2026-12-19T20:59:59.999Z','yyyyMMdd'),'20261219');
  assert.equal(formatWIB('2026-12-19T21:00:00.000Z','yyyyMMdd'),'20261220');
  if (previous===undefined) assert.equal(globalThis.__salfanetTimezoneAutoRefreshStarted,undefined);
});
