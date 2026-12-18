import test from 'node:test';
import assert from 'node:assert/strict';
import {validateIndependentEvidence,workerBaseline,initialBaseline} from './verify-independent-upgrade-evidence.mjs';
const expected={commit:'a'.repeat(40),tree:'b'.repeat(40),archiveSha256:'c'.repeat(64)};
const fixture={format:'hadramout-vm-evidence-v1',baselineCommit:workerBaseline,
 testedCommit:expected.commit,tree:expected.tree,archiveSha256:expected.archiveSha256,
 nodeVersion:'v24.22.3',productionApproved:false,approvalTransport:'fixture',gitTransport:'local-bundle-fixture'};
test('valid isolated evidence is never production approval',()=>{
 const report=validateIndependentEvidence(fixture,expected);
 assert.equal(report.isolatedVmAcceptance,true);
 assert.equal(report.canonicalMainQualified,false);
 assert.equal(report.productionApproved,false);
 assert.equal(report.approvalEligible,false);
 assert.equal(Object.hasOwn(report,'labAccepted'),false);
});
for(const [key,value] of Object.entries({format:'wrong',baselineCommit:'d'.repeat(40),
 testedCommit:'e'.repeat(40),tree:'f'.repeat(40),archiveSha256:'0'.repeat(64),
 nodeVersion:'v22.24.0',productionApproved:true,approvalTransport:'production',gitTransport:'canonical-main'})){
 test('reject mismatched '+key,()=>assert.throws(()=>validateIndependentEvidence({...fixture,[key]:value},expected)));
}
test('reject absent fixture identity',()=>assert.throws(()=>validateIndependentEvidence({...fixture,gitTransport:undefined},expected)));

test('independent current-host requires Node22 and initial baseline, panel only',()=>{
 const current={...fixture,baselineCommit:initialBaseline,nodeVersion:'v22.24.0'};
 const r=validateIndependentEvidence(current,expected,'independent-current');
 assert.equal(r.panelOnlyUpgrade,true);
 assert.equal(r.approvalEligible,false);
 assert.throws(()=>validateIndependentEvidence(fixture,expected,'independent-current'));
 assert.throws(()=>validateIndependentEvidence(current,expected,'independent-full'));
 assert.throws(()=>validateIndependentEvidence(current,expected,'unknown'));
});

test('canonical qualification requires real transport and correct baseline, never production approval',()=>{
 const full={...fixture,gitTransport:'canonical-main'};
 const current={...full,baselineCommit:initialBaseline,nodeVersion:'v22.24.0'};
 for(const [v,mode] of [[full,'canonical-full'],[current,'canonical-current']]){
  const r=validateIndependentEvidence(v,expected,mode);
  assert.equal(r.canonicalMainQualified,true);
  assert.equal(r.productionApproved,false);
  assert.equal(r.approvalEligible,false);
  assert.equal(Object.hasOwn(r,'labAccepted'),false);
  assert.throws(()=>validateIndependentEvidence({...v,gitTransport:'local-bundle-fixture'},expected,mode));
 }
 assert.throws(()=>validateIndependentEvidence(full,expected,'canonical-current'));
 assert.throws(()=>validateIndependentEvidence(current,expected,'canonical-full'));
});
