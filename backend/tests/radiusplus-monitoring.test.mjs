import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventoryQuery,terminalVersion} from '../src/lib/network/starlink-inventory.ts';
import {starlinkReadiness,parseStarlinkDiagnostics} from '../src/lib/network/starlink-diagnostics.ts';
import {parsePublishedRefs,shareDisplayReads} from '../src/server/update-readiness.ts';

test('Starlink route and UT configuration are independent, unique, and never returned to the client',()=>{
  const ready=starlinkReadiness(JSON.stringify({a:'192.168.100.1',b:'10.0.0.1',c:'10.0.0.1',d:'localhost'}),
    JSON.stringify({a:'ut-alpha',b:'ut-beta',c:'ut-gamma',d:'ut-gamma'}));
  assert.deepEqual(ready('a'),{routeConfigured:true,identityConfigured:true});
  assert.deepEqual(ready('b'),{routeConfigured:false,identityConfigured:true});
  for (const key of ['c','d','missing','toString',null]) assert.deepEqual(ready(key),{routeConfigured:false,identityConfigured:false});
  assert.equal(starlinkReadiness('{','{}')('a').routeConfigured,false);
});

test('Starlink treats a gRPC application failure as unknown even with a matching terminal',()=>{
  const id='ut-test-dish', dishGetDiagnostics={id,alerts:{dishThermalShutdown:true,motorsStuck:false}};
  for(const status of [{code:1},{code:'0'},null,[]]) {
    assert.equal(parseStarlinkDiagnostics({status,dishGetDiagnostics},id).state,'diagnostics-failed');
  }
  const ok=parseStarlinkDiagnostics({status:{code:0},dishGetDiagnostics},id);
  assert.deepEqual(ok.diagnostics.activeAlerts,['dishThermalShutdown']);
  assert.equal(parseStarlinkDiagnostics({dishGetDiagnostics},'ut-another').state,'identity-mismatch');
});

test('Starlink pagination after 500 rows, search literals and optimistic versions',()=>{
  const page=inventoryQuery(new URLSearchParams({page:'22',q:' wan_% '}));
  assert.equal(page.skip,504);
  assert.equal(page.limit,24);
  assert.equal(page.where.OR[2].endpointKey.contains,'wan\\_\\%');
  assert.equal(inventoryQuery(new URLSearchParams()).limit,500);
  for (const n of ['0','-2','0x4','NaN','3.5','1000000']) assert.equal(inventoryQuery(new URLSearchParams({page:n})),null);
  assert.equal(inventoryQuery(new URLSearchParams({q:'س'.repeat(101)})),null);
  const date=new Date().toISOString();
  assert.equal(terminalVersion(date).toISOString(),date);
  assert.equal(terminalVersion(undefined),undefined);
  for(const v of [null,{},12,'yesterday','2026-01-01']) assert.throws(()=>terminalVersion(v));
});

test('distinguish absent, lightweight and annotated server-approved tags from invalid metadata',()=>{
  const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40);
  const main=a+'\trefs/heads/main',tag=b+'\trefs/tags/server-approved',peel=c+'\trefs/tags/server-approved^{}';
  assert.deepEqual(parsePublishedRefs(main),{main:a,tag:null});
  assert.deepEqual(parsePublishedRefs(main+'\n'+tag),{main:a,tag:b});
  assert.deepEqual(parsePublishedRefs([main,peel,tag].join('\n')),{main:a,tag:c});
  for(const value of [tag,'',main+'\n'+peel,main+'\n'+main,main+'\n'+tag+'-old','bad\trefs/heads/main'])
    assert.equal(parsePublishedRefs(value),null);
});

test('overlapping display reads share one result, confirmation and later reads are always fresh',async()=>{
  let calls=0;
  const read=shareDisplayReads(async()=>++calls);
  assert.deepEqual(await Promise.all([read(),read(),read(true),read()]),[1,1,2,1]);
  assert.equal(await read(),3);
  const flaky=shareDisplayReads(async()=>{if(++calls===4)throw Error('offline');return calls;});
  await assert.rejects(flaky());
  assert.equal(await flaky(),5);
});
