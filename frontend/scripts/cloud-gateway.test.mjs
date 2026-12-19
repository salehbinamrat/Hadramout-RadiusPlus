import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planGateway,inspectReport} from '../src/lib/cloud-gateway.ts';

const base={host:'8.8.4.4',port:'51820',subnet:'10.242.31.0/24',existing:'192.168.0.0/16',sites:[]};
const v6={slot:'17',kind:'relay',nas:'192.168.7.1'};
const v7={slot:'11',kind:'v7',nas:''};
const plan=(patch={})=>planGateway({...base,...patch});
test('separate cloud gateway starts as a two-host point-to-point template',()=>{
  const result=plan();
  assert.deepEqual(result.map(d=>d.id),['hub','mini']);
  const [hub,mini]=result;
  assert.deepEqual(hub.peers,[['10.242.31.2']]);
  assert.match(mini.text,/Endpoint = 8\.8\.4\.4:51820/);
  assert.match(mini.text,/PersistentKeepalive = 25/);
  for(const device of result)assert.doesNotMatch(device.text,/0\.0\.0\.0\/0|PostUp|PreUp|iptables|MASQUERADE/i);
});
test('mixed fleet preserves NAS sources and stable slots without exposing LAN ranges',()=>{
  const [hub,mini,v7site,relay]=plan({sites:[v7,v6]});
  assert.deepEqual(hub.peers,[['10.242.31.2'],['10.242.31.11'],['10.242.31.17','192.168.7.1']]);
  assert.deepEqual(mini.peers,[['10.242.31.1','10.242.31.11','192.168.7.1']]);
  assert.match(v7site.text,/interface\/wireguard/);
  assert.match(v7site.text,/dst-address=10\.242\.31\.2\/32/);
  assert.doesNotMatch(v7site.text,/private-key|192\.168\./i);
  assert.doesNotMatch(relay.text,/interface\/wireguard|192\.168\.7\.1\/32/);
  assert.equal(plan({sites:[v6]})[2].text,relay.text);
  for(const device of [hub,mini,v7site,relay])assert.doesNotMatch(device.text,/\/24|\/16|\/0\b/);
});
test('conflicts, bad hosts and invalid or unsafe routes stop all exports',()=>{
  for(const host of ['localhost','127.0.0.1','10.0.0.1','100.65.1.2','192.0.2.1','169.254.1.1','224.0.0.1','9.9.9.9\n[Peer]','1.01.2.3'])assert.throws(()=>plan({host}));
  for(const port of ['0','-1','65536','53','22','51820\n','0xFFFF'])assert.throws(()=>plan({port}));
  for(const subnet of ['192.168.1.0/24','10.0.0.7/24','172.32.0.0/24','10.0.0.0/8'])assert.throws(()=>plan({subnet}));
  for(const existing of ['10.242.31.128/25','10.242.31.2/32','invalid','10.0.0.0/8'])assert.throws(()=>plan({existing}));
  for(const sites of [[v6,v6],[v7,{...v6,slot:'11'}],[v6,{...v6,slot:'13'}],[{...v7,slot:'2'}],[{...v6,nas:'10.242.31.9'}],[{...v6,nas:'8.8.8.8'}],[{...v6,kind:'unknown'}]])assert.throws(()=>plan({sites}));
});
test('diagnostics distinguish a fresh handshake from a working RADIUS service',()=>{
  const clock=1777000000;
  const doc={version:1,at:clock,local:'10.242.31.1',port:51820,forward:false,
    peers:[{allowed:['10.242.31.2'],age:42,rx:true,tx:true}]};
  const inspect=(patch={})=>inspectReport(JSON.stringify({...doc,...patch}),plan(),clock);
  assert.equal(inspect().healthy,true);
  for(const age of [null,240])assert.equal(inspect({peers:[{...doc.peers[0],age}]}).healthy,false);
  assert.equal(inspect({peers:[{...doc.peers[0],rx:false}]}).healthy,false);
  assert.equal(inspect({peers:[]}).healthy,false);
  for(const patch of [{at:clock-600},{at:clock+600},{local:'10.0.0.1'},{port:1},{privateKey:true},{peers:[{}]}])assert.throws(()=>inspect(patch));
  assert.throws(()=>inspectReport('not json',plan(),clock));
  const mixed=plan({sites:[v7,v6]});
  const peers=mixed[0].peers.map(allowed=>({allowed,rx:true,tx:true,age:10}));
  assert.equal(inspectReport(JSON.stringify({...doc,peers}),mixed,clock).healthy,false);
  assert.equal(inspectReport(JSON.stringify({...doc,peers,forward:true}),mixed,clock).healthy,true);
});
test('the remote planner stays separate from the local VPN controls',()=>{
  const read=file=>readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
  const page=read('app/admin/network/vpn-client/page.tsx');
  assert.match(page,/<CloudGatewayPanel/);
  assert.doesNotMatch(page,/Memeriksa/);
  assert.doesNotMatch(read('components/network/CloudGatewayPanel.tsx'),/fetch\(|apiAdmin|localStorage|sessionStorage|dangerouslySetInnerHTML/);
});
