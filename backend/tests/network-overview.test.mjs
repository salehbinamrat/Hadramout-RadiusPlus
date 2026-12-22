import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp,readFile,writeFile,symlink,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeHttpPort, tunnelOrigin, withAuthOrigin, updateAuthOrigins } from '../src/server/network/tunnel-settings.ts';
import { currentConnections, listenPort, readConnections, systemdStatus, tunnelStatus } from '../src/server/network/tunnel-status.ts';
import { matchRouters, vpnDirectory, vpnClientDetail, vpnProtocolPatch } from '../src/server/network/vpn-directory.ts';
import { vpnStatistics,builtinNeeds } from '../../frontend/src/lib/vpn-overview.ts';

test('systemd unit state is distinct from package availability and startup mode',() => {
  assert.deepEqual(systemdStatus('ActiveState=failed\nUnitFileState=enabled\nLoadState=loaded\n'),
    {serviceStatus:'failed',serviceEnabled:true});
  assert.deepEqual(systemdStatus('LoadState=not-found\nActiveState=inactive'),
    {serviceStatus:'not-installed',serviceEnabled:null});
  assert.equal(systemdStatus('ActiveState=inactive\nUnitFileState=disabled').serviceEnabled,false);
  assert.equal(systemdStatus('').serviceStatus,'unknown');
});

test('live HA gauge distinguishes zero from missing, old registration logs and ambiguous samples',async () => {
  const gauge = 'cloudflared_tunnel_ha_connections';
  assert.equal(currentConnections(gauge+' 0'),0);
  assert.equal(currentConnections('# HELP '+gauge+' metric\n'+gauge+'{region="lab"} 4.0\n'),4);
  for (const sample of ['Registered tunnel connection',gauge+' -1',gauge+' 1.5',gauge+' 2\n'+gauge+' 3',gauge+'_total 5'])
    assert.equal(currentConnections(sample),null);
  const mock = async (url,options) => {
    assert.equal(url,'http://127.0.0.1:20241/metrics');
    assert.equal(options.redirect,'error');
    assert.ok(options.signal);
    return new Response(gauge+' 3');
  };
  assert.equal(await readConnections('20241',mock),3);
  assert.equal(await readConnections('0',mock),null);
  assert.equal(await readConnections('20241',async()=>new Response(gauge+' 3',{status:503})),null);
  assert.equal(await readConnections('20241',async()=>new Response(gauge+' 3\n'+' '.repeat(1048576))),null);
  assert.equal(await readConnections('20241',async()=>{throw Error('offline')}),null);
});

test('one local service read per probe, no gauge request for stopped services', async () => {
  let gauges=0, units=0;
  const probes = {version:async()=>({installed:true,version:'lab'}),tokenPresent:async()=>true,
    port:async()=>'8080',gauge:async()=>++gauges,
    unit:async()=>({serviceStatus:++units===1?'failed':'active',serviceEnabled:false})};
  const stopped = await tunnelStatus(probes);
  assert.equal(stopped.cloudflared.connections,null);
  assert.equal(gauges,0);
  const live = await tunnelStatus(probes);
  assert.equal(live.cloudflared.connections,1);
  assert.deepEqual(live.cloudflared.tunnelConfig,{hasToken:true});
  assert.equal(units,2);
});

test('tunnel address must be a domain, preserving unrelated environment entries and CRLF',() => {
  assert.equal(tunnelOrigin(' HTTPS://Example.COM/ '),'https://example.com');
  for (const input of ['','localhost','http://example.com','example.org/extra','example.com:443','127.0.0.1','bad host','test..net','a@b.com'])
    assert.equal(tunnelOrigin(input),null);
  const before = '# NEXTAUTH_URL=example\r\nOTHER_NEXTAUTH_URL=keep\r\nNEXTAUTH_URL=old\r\n';
  const after = withAuthOrigin(before,'https://example.com');
  assert.equal(after,before.replace('old','"https://example.com"'));
  assert.equal(withAuthOrigin(after,'https://example.com'),after);
});

test('alias and copied environment files roll back on failed company update and retry cleanly',async t => {
  const dir=await mkdtemp(join(tmpdir(),'radiusplus-env-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const paths=['root','backend','frontend'].map(x=>join(dir,x));
  await writeFile(paths[0],'NEXTAUTH_URL=previous\n');
  await symlink(paths[0],paths[1]);
  await writeFile(paths[2],'OTHER=keep\n');
  const values=()=>Promise.all(paths.map(f=>readFile(f,'utf8')));
  const original=await values();
  const url='https://example.com';
  await assert.rejects(updateAuthOrigins(paths,url,async()=>{throw Error('offline')}));
  assert.deepEqual(await values(),original);
  await updateAuthOrigins(paths,url,async()=>{});
  assert.deepEqual(await values(),original.map(text=>withAuthOrigin(text,url)));
  await assert.rejects(updateAuthOrigins([],url,async()=>{}));
});

test('HTTP listen changes preserve TLS and comments and restore contents on reload failure',async t => {
  const dir=await mkdtemp(join(tmpdir(),'radiusplus-nginx-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'nginx.conf');
  const text='  listen 80 default_server;\nlisten [::]:80;\nlisten 443 ssl;\n# listen 8080;\n';
  assert.equal(listenPort(text),'80');
  assert.equal(listenPort('listen 443 ssl;'),null);
  assert.equal(listenPort(text+'listen 8080;'),null);
  await writeFile(path,text);
  await assert.rejects(changeHttpPort(path,'8080',async()=>{throw Error('configuration rejected')}));
  assert.equal(await readFile(path,'utf8'),text);
  await changeHttpPort(path,'8080',async()=>{});
  assert.equal(await readFile(path,'utf8'),text.replace('80 default','8080 default').replace(']:80;',']:8080;'));
});

test('VPN summary runs only two independent projections and excludes connection details',async () => {
  const calls=[];
  const db = {
    vpnClient:{findMany:async ({select})=>{calls.push(select);return [{id:'a',vpnIp:'test',isRadiusServer:true,isActive:true}]}},
    vpnServer:{findMany:async ({select})=>{calls.push(select);return []}},
  };
  const data=await vpnDirectory(db,'summary');
  assert.equal(data.radiusServerIp,'test');
  assert.equal(calls.length,2);
  for (const projection of calls) for (const key of ['password','apiPassword','clientPrivateKey','secret']) {
    assert.ok(projection && !(key in projection));
  }
  assert.deepEqual(await vpnDirectory({vpnClient:{findMany:async()=>[]}},'l2tp'),{clients:[],vpnServers:[]});
});

test('VPN does not guess the router when two clients or NAS records share an IP',async () => {
  const a={id:'a',vpnIp:'shared'},b={id:'b',vpnIp:'shared'};
  const unlinked={vpnClientId:null,nasname:'shared',secret:crypto.randomUUID()};
  const explicit={...unlinked,vpnClientId:'a',secret:crypto.randomUUID()};
  const match=(clients,links)=>matchRouters(clients,links).map(row=>row.nasSecret);
  assert.deepEqual(match([a,b],[unlinked]),[null,null]);
  assert.deepEqual(match([a,b],[explicit]),[explicit.secret,null]);
  assert.deepEqual(match([a],[unlinked,unlinked]),[null]);
  assert.deepEqual(match([a],[unlinked]),[unlinked.secret]);
  const db={vpnClient:{findUnique:async()=>b,count:async()=>2},router:{findMany:async()=>[unlinked]}};
  assert.equal((await vpnClientDetail(db,'b')).nasSecret,null);
});

test('VPN status counts include configured WireGuard and OpenVPN, excluding disabled servers',() => {
  const servers=[{wgEnabled:true},{openVpnEnabled:true},{l2tpEnabled:true},{pptpEnabled:true,sstpEnabled:true},{}]
    .map(row=>({...row,isActive:true}));
  servers.push({isActive:false,l2tpEnabled:true});
  assert.deepEqual(vpnStatistics(servers),{totalServers:6,activeServers:4,l2tpServers:1,sstpServers:1});
  assert.deepEqual(builtinNeeds([],false,false,'l2tp'),{wg:false,l2tp:false});
  assert.deepEqual(builtinNeeds([],false,true,'wireguard'),{wg:true,l2tp:false});
  assert.deepEqual(builtinNeeds([{vpnServerId:'__vps_l2tp_server__'}],false,false,''),{wg:false,l2tp:true});
  assert.deepEqual(builtinNeeds([],true,false,''),{wg:true,l2tp:true});
});

test('editing a VPN server preserves every omitted protocol and port',()=>{
  assert.deepEqual(vpnProtocolPatch({name:'site'}),{});
  assert.deepEqual(vpnProtocolPatch({apiPort:'8729',pptpEnabled:false}),{apiPort:8729,pptpEnabled:false});
  assert.deepEqual(vpnProtocolPatch({wgEnabled:true,wgPort:51820}),{wgEnabled:true,wgPort:51820});
  for (const bad of [{wgPort:65536},{apiPort:0},{apiPort:'8728x'},{wgEnabled:'false'},{wgPort:[]}])
    assert.equal(vpnProtocolPatch(bad),null);
});

test('The router list and RouterOS scripts use the UDP endpoint independently of Cloudflare', async () => {
  const { radiusServerAddress, routerOsSecret, usableRadiusIPv4 } = await import('../src/server/network/radius-endpoint.ts');
  const networks = {
    docker0:[{address:'172.17.0.1'}],wg0:[{address:'10.200.0.1'}],eth0:[{address:'10.0.3.39'}],
  };
  assert.equal(radiusServerAddress({NEXTAUTH_URL:'https://isp.example'},networks),'10.0.3.39');
  assert.equal(radiusServerAddress({RADIUS_SERVER_IP:'10.0.3.40'},networks),'10.0.3.40');
  assert.equal(radiusServerAddress({RADIUS_SERVER_IP:'isp.example'},networks),'');
  const multiple = {...networks,eth1:[{address:'10.0.4.16'}]};
  assert.equal(radiusServerAddress({},multiple),'');
  assert.equal(radiusServerAddress({VPS_IP:'10.0.4.16'},multiple),'10.0.4.16');
  assert.equal(radiusServerAddress({VPS_IP:'10.0.5.15'},multiple),'');
  assert.equal(radiusServerAddress({},{}),'');
  assert.equal(usableRadiusIPv4('192.168.220.1'),true);
  for (const value of ['127.0.0.1','0.0.0.0','192.168.3.1\n','239.1.1.1']) assert.equal(usableRadiusIPv4(value),false);
  assert.equal(routerOsSecret('word$1 #'),'"word\\$1 #"');
  assert.equal(routerOsSecret('a\nb123'),null);
});
