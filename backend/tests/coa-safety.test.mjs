import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const src = fs.readFileSync(new URL('../src/server/services/radius/coa.service.ts', import.meta.url), 'utf8');
const {outputText,diagnostics} = ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
assert.equal(diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
function fixture(responses=[]) {
  const calls=[],writes=[],removed=[],logs=[];
  const module={exports:{}};
  const deps={
    '@/server/crypto/secret-vault': {decryptSecretSafe:v=>v==='enc:v1:fixture'?'resolved-lab':null},
    'server-only':{},util:{promisify:fn=>fn},
    child_process:{execFile:async(...args)=>{
      calls.push(args);
      const next=responses.shift();
      if(next instanceof Error) throw next;
      return next ?? {stdout:'Received Disconnect-ACK Id 1 from 192.0.2.1:3799',stderr:''};
    }},
    'fs/promises':{mkdtemp:async()=>'/tmp/fixture-private',writeFile:async(...args)=>{writes.push(args)},rm:async(...args)=>{removed.push(args)}}
  };
  vm.runInNewContext(outputText,{module,exports:module.exports,require:id=>{
    if(Object.hasOwn(deps,id))return deps[id];throw Error('Unmocked '+id);
  },process:{env:{}},console:{log:(...args)=>logs.push(args),warn:(...args)=>logs.push(args),error:(...args)=>logs.push(args)},setTimeout:(fn)=>fn(),Promise,Date,Map,Set});
  return {svc:module.exports,calls,writes,removed,logs};
}
const session={username:'card-A',acctSessionId:'session-1',nasIpAddress:'192.0.2.1',nasSecret:'fixture-secret'};
test('the checked vault value reaches only the private radclient file',async()=>{
  const f=fixture();
  assert.ok((await f.svc.sendDisconnectRequest({...session,nasSecret:'enc:v1:fixture'})).success);
  assert.equal(f.writes[1][1],'resolved-lab\n');
  assert.equal(f.writes[1][2].mode,0o600);
  assert.equal((await f.svc.sendDisconnectRequest({...session,nasSecret:'enc:v1:unreadable'})).success,false);
  assert.equal(f.calls.length,1);
  assert.doesNotMatch(JSON.stringify([f.calls,f.logs]),/resolved-lab|enc:v1:/);
});
test('only the actual expected ACK on a successful process confirms disconnect',async()=>{
  const f=fixture();
  const r=await f.svc.sendDisconnectRequest(session);
  assert.equal(r.success,true);
  const args=f.calls[0][1];
  assert.ok(args.includes('-S'));assert.equal(args.includes(session.nasSecret),false);
  assert.equal(f.writes.length,2);
  for(const w of f.writes){assert.equal(w[2].mode,0o600);assert.equal(w[2].flag,'wx');}
  assert.equal(f.writes[1][1],session.nasSecret+'\n');
  assert.match(f.writes[0][1],/Acct-Session-Id="session-1"/);
  assert.equal(f.removed.length,1);
  assert.doesNotMatch(JSON.stringify([r,f.logs]),/fixture-secret|card-A|session-1/);
});
test('quoted text, wrong packet kind, conflicting packets, failed process and NAK are not ACK',async()=>{
  const bad=Object.assign(new Error('secret leaked by process'),{stdout:'Received Disconnect-ACK Id 1',stderr:'fixture-secret'});
  for(const output of [
    {stdout:'Expected Disconnect-ACK but no packet',stderr:''},
    {stdout:'Reply-Message = "Disconnect-ACK"',stderr:''},
    {stdout:'Received CoA-ACK Id 1',stderr:''},
    {stdout:'Received Disconnect-ACK Id 1\nReceived Disconnect-NAK Id 1',stderr:''},
    {stdout:'Received Disconnect-ACK Id 1',stderr:'No reply from NAS'},
    {stdout:'Received Disconnect-NAK Id 1',stderr:''},bad
  ]){
    const f=fixture([output]);const r=await f.svc.sendDisconnectRequest(session);
    assert.equal(r.success,false);assert.equal(f.calls.length,1);
    assert.doesNotMatch(JSON.stringify([r,f.logs]),/fixture-secret|secret leaked by process/);
    assert.equal(f.removed.length,1);
  }
});
test('unsafe attributes, missing identity, absent secret and invalid port never send a packet',async()=>{
  for(const [s,opts] of [
    [{nasIpAddress:'192.0.2.1',nasSecret:'fixture-secret'},undefined],
    [{...session,username:'card\nUser-Name=other'},undefined],
    [{...session,acctSessionId:'id"fake'},undefined],
    [{...session,framedIpAddress:'1.2.3.4\nUser-Name=other'},undefined],
    [{...session,nasSecret:''},undefined],
    [session,{port:'65536'}]
  ]){
    const f=fixture();assert.equal((await f.svc.sendDisconnectRequest(s,opts)).success,false);
    assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
  }
  for(const profile of [{},{groupName:'g\nUser-Name=other'},{rateLimit:'1M/1M\\n'},{downloadSpeed:Infinity,uploadSpeed:1}]){
    const f=fixture();assert.equal((await f.svc.sendCoARequest(session,profile)).success,false);
    assert.equal(f.calls.length,0);
  }
});
test('all sessions are disconnected independently, and partial profile success is not total success',async()=>{
  const second={...session,acctSessionId:'session-2',nasIpAddress:'192.0.2.2'};
  const f=fixture();const results=await f.svc.disconnectUserSessions(session.username,[session,second]);
  assert.equal(results.length,2);assert.equal(f.calls.length,2);assert.ok(results.every(r=>r.success));
  const g=fixture([{stdout:'Received CoA-ACK Id 1',stderr:''},{stdout:'Received CoA-NAK Id 2',stderr:''}]);
  const r=await g.svc.applyProfileChangeToActiveSessions(session.username,[session,second],{rateLimit:'1M/1M 2M/2M'});
  assert.equal(r.success,false);assert.equal(r.action,'coa');assert.equal(r.results.length,2);
  assert.match(g.writes[0][1],/Mikrotik-Rate-Limit="1M\/1M 2M\/2M"/);
});
test('timeout retry is bounded and never turns a missing reply into success',async()=>{
  const f=fixture([{stdout:'No reply from server',stderr:''},{stdout:'No reply from server',stderr:''}]);
  assert.equal((await f.svc.sendDisconnectRequest(session)).success,false);assert.equal(f.calls.length,2);assert.equal(f.removed.length,1);
});
