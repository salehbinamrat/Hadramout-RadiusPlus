import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assignedNasAllowed,subscriptionAccess} from '../src/server/services/radius/access-policy.ts';
test('only an unambiguous enabled RADIUS router can serve its assigned records',async()=>{
 const item={id:'a',isActive:true,authMode:'radius'};
 const db=rows=>({router:{findMany:async ({take,where})=>{assert.equal(take,2);assert.equal(where.OR[0].nasname,'192.0.2.1');return rows}}});
 for(const rows of [[],[item,item],[{...item,isActive:false}],[{...item,authMode:'local'}],[{...item,id:'b'}]]){
  assert.equal(await assignedNasAllowed(db(rows),'a','192.0.2.1'),false);
 }
 assert.equal(await assignedNasAllowed(db([item]),'a','192.0.2.1'),true);
 assert.equal(await assignedNasAllowed(db([item]),'a',''),false);
});
test('PPPoE access honours service suspension, exact deadline and explicit billing exception',()=>{
 const now=new Date();
 const u={expiredAt:now,autoIsolationEnabled:true,status:'active'};
 for(const status of ['blocked','stop','suspended','UNKNOWN','active'])assert.equal(subscriptionAccess({...u,status},now),'reject');
 assert.equal(subscriptionAccess({...u,status:'isolated'},now),'isolation');
 assert.equal(subscriptionAccess({...u,autoIsolationEnabled:false},now),'ordinary');
 assert.equal(subscriptionAccess({...u,expiredAt:null},now),'ordinary');
});
