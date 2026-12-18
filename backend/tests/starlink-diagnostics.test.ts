import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectedStarlinkIdentity, parseStarlinkDiagnostics, readStarlinkDiagnostics } from '../src/lib/network/starlink-diagnostics';

const id='ut01000000-00000000-00012345';
const other='ut01000000-00000000-00054321';
test('one uniquely configured terminal identity per operator route',()=>{
  assert.equal(expectedStarlinkIdentity('wan1',JSON.stringify({wan1:id,wan2:other})),id);
  for(const raw of ['{}','[]','null','broken',JSON.stringify({wan1:id,wan2:id}),JSON.stringify({wan1:'KIT123'}),JSON.stringify({wan1:'https://example.test'})])assert.equal(expectedStarlinkIdentity('wan1',raw),null);
});
test('diagnostics from the matching dish only, with optional data kept unknown',()=>{
  const response={dishGetDiagnostics:{id,hardwareVersion:'rev3_proto2',softwareVersion:'example.uterm',disablementCode:'OKAY',alerts:{obstructed:true,motorsStuck:false},location:{enabled:true,latitude:12,longitude:34}}};
  assert.deepEqual(parseStarlinkDiagnostics(response,id),{state:'diagnostics-verified',diagnostics:{id,hardwareVersion:'rev3_proto2',softwareVersion:'example.uterm',disablementCode:'OKAY',activeAlerts:['obstructed']}});
  assert.deepEqual(parseStarlinkDiagnostics(response,other),{state:'identity-mismatch'});
  assert.deepEqual(parseStarlinkDiagnostics({dishGetDiagnostics:{id}},id),{state:'diagnostics-verified',diagnostics:{id,hardwareVersion:null,softwareVersion:null,disablementCode:null,activeAlerts:null}});
  assert.deepEqual(parseStarlinkDiagnostics({dishGetDiagnostics:{id,alerts:{obstructed:'false'}}},id),{state:'diagnostics-verified',diagnostics:{id,hardwareVersion:null,softwareVersion:null,disablementCode:null,activeAlerts:null}});
  for(const raw of [null,[],{}, {wifiGetDiagnostics:{id}}, {dishGetDiagnostics:{id:'KIT123'}},{dishGetDiagnostics:{id},wifiGetDiagnostics:{id}}])assert.deepEqual(parseStarlinkDiagnostics(raw,id),{state:'diagnostics-failed'});
});
test('invalid identity or non-private address fails before starting an external process',async()=>{
  assert.deepEqual(await readStarlinkDiagnostics('192.168.100.1',null),{state:'identity-unconfigured'});
  for(const host of ['127.0.0.1','example.test','8.8.8.8','169.254.169.254'])assert.deepEqual(await readStarlinkDiagnostics(host,id),{state:'diagnostics-failed'});
});
