import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {normalizeAddress, pairTemplates, readPair, savePair} from '../src/lib/lightsail-pair.ts';
import {defaults,inspectReport} from '../src/lib/cloud-gateway.ts';

const settings={host:'8.8.4.4',port:defaults.port,subnet:defaults.subnet};
const input={...settings,aws:'172.18.16.0/20',dell:'192.168.22.0/24، 10.0.0.0/16'};
test('Lightsail draft round trip excludes both route inventories and unknown fields',()=>{
  const raw=savePair({...input,privateKey:'never'});
  assert.deepEqual(readPair(raw),settings);
  assert.doesNotMatch(raw,/never|172\.18|192\.168|10\.0\./);
  assert.equal(normalizeAddress('١٠.۲۴۲.٣١.٠/۲۴'),'10.242.31.0/24');
});
test('malformed or overlarge drafts do not echo the selected file or override the host',()=>{
  const parsed=JSON.parse(savePair(input));
  for(const raw of ['{never','x'.repeat(2049),'null',...[
      {kind:'other'},{version:0},{privateKey:'never'},{host:'127.0.0.1'},{host:['8.8.4.4']},
      {subnet:'0.0.0.0/0'},{port:'51820\nPostUp=never'},{port:51820},{port:'1812'},{port:'1813'},{port:'3799'},
      {sites:[{}]},{subnet:'10.9.1.1/24'}].map(patch=>JSON.stringify({...parsed,...patch}))]) {
    assert.throws(()=>readPair(raw),err=>err.message.includes('Lightsail') && !err.message.includes('never'));
  }
});
test('both route inventories are mandatory and checked separately, including partial and supernet overlap',()=>{
  for(const [key,label] of [['aws',/AWS/],['dell',/Dell/]]){
    for(const bad of ['',',، ','10.242.31.128/25','10.0.0.0/8','0.0.0.0/0','10.0.0.1/24','bad']){
      assert.throws(()=>pairTemplates({...input,[key]:bad}),label);
    }
  }
});
test('the two Linux templates retain host-only routes and keep the public endpoint on Dell only',()=>{
  const [hub,dell,...other]=pairTemplates({...input,sites:[{kind:'v7',slot:'4',nas:''}]});
  assert.equal(other.length,0);
  assert.deepEqual(hub.peers,[[dell.ip]]);
  assert.deepEqual(dell.peers,[[hub.ip]]);
  assert.match(hub.text,/ListenPort = 51820/);
  assert.doesNotMatch(hub.text,/Endpoint/);
  assert.match(dell.text,/Endpoint = 8\.8\.4\.4:51820\nPersistentKeepalive = 25/);
  for(const d of [hub,dell]){
    assert.equal(d.forwards,false);assert.equal(d.router,false);
    assert.match(d.text,/PrivateKey = <LOCAL_PRIVATE_KEY>/);
    assert.doesNotMatch(d.text,/PostUp|PreUp|MASQUERADE|iptables|\/0\b|\/24|1812|1813|3799|192\.168|172\.18/);
  }
  const report={version:1,at:1234,local:hub.ip,port:51820,forward:false,
    peers:[{allowed:[dell.ip],age:13,rx:true,tx:true}]};
  assert.ok(inspectReport(JSON.stringify(report),[hub],1234).healthy);
  assert.throws(()=>inspectReport(JSON.stringify(report),[dell],1234));
});
test('the Lightsail planner is local and does not issue remote operations',()=>{
  const text=readFileSync(new URL('../src/components/network/LightsailPair.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(text,/fetch\(|apiAdmin|localStorage|sessionStorage|dangerouslySetInnerHTML|XMLHttpRequest/);
});
