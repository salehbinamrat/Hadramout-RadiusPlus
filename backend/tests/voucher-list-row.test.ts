import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapVoucherListRow } from '../src/lib/voucher-list-row';

const fixture = {
  id:'fixture-card', code:'TEST001', password:null, profileId:'p1',
  routerId:null, agentId:null, voucherType:'same', codeType:'numeric', status:'WAITING',
  createdAt:new Date('2026-12-10T00:00:00Z'), updatedAt:new Date('2026-12-10T00:00:00Z'),
  batchCode:'BATCH-fixture', expiresAt:null, firstLoginAt:null, lastUsedBy:null, orderId:null,
  'profile.name':'باقة تجريبية','profile.sellingPrice':200,'profile.validityValue':3,
  'profile.validityUnit':'DAYS','profile.usageQuota':209715200n,'profile.usageDuration':3,
  'router.id':null,'agent.id':null,
};
test('quota-limited and unlimited cards both serialize, including optional associations',()=>{
  for(const quota of [209715200n,0n,null]){
    const raw={...fixture,'profile.usageQuota':quota};
    const card=JSON.parse(JSON.stringify(mapVoucherListRow(raw)));
    assert.equal(card.id,fixture.id);
    assert.equal(card.status,'WAITING');
    assert.equal(card.profile.usageQuota,quota===null?null:Number(quota));
    assert.equal(card.router,null);
    assert.equal(card.agent,null);
    assert.equal(Object.hasOwn(card,'profile.usageQuota'),false);
  }
});
test('cards with router and agent retain associations, never raw aliases or extra columns',()=>{
  const raw={...fixture,routerId:'r1',agentId:'a1','router.id':'r1','router.name':'Router 1','router.shortname':'R1','agent.id':'a1','agent.name':'موزع','agent.phone':'TEST-CONTACT',unexpectedBigint:1n};
  const card=JSON.parse(JSON.stringify(mapVoucherListRow(raw)));
  assert.deepEqual(card.router,{id:'r1',name:'Router 1',shortname:'R1'});
  assert.deepEqual(card.agent,{id:'a1',name:'موزع',phone:'TEST-CONTACT'});
  assert.equal(Object.hasOwn(card,'unexpectedBigint'),false);
  assert.equal(Object.keys(card).some(k=>k.includes('.')),false);
});
