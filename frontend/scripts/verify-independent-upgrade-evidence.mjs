// Independent VM evidence ONLY. Never generate the production approval asset.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';

export const repository='salehbinamrat/Hadramout-Radius2';
export const initialBaseline='3cb06bde855b81ae76a30c7da3f6f982a05fa25f';
export const workerBaseline='5c3ef5eb105c42550c0ebe1ade0d699f3c8413bc';
const sha=/^[a-f0-9]{40}$/;
const digest=/^[a-f0-9]{64}$/;

export function validateIndependentEvidence(v,expected,mode="independent-full") {
  assert.ok(["independent-full","independent-current","canonical-full","canonical-current"].includes(mode));
  const panelOnly=mode.endsWith("-current");
  const canonical=mode.startsWith("canonical-");
  const transport=canonical?"canonical-main":"local-bundle-fixture";
  const baseline=panelOnly?initialBaseline:workerBaseline;
  assert.ok(v && typeof v==='object' && !Array.isArray(v));
  assert.equal(v.format,'hadramout-vm-evidence-v1');
  assert.equal(v.baselineCommit,baseline);
  assert.match(expected.commit,sha);
  assert.match(expected.tree,sha);
  assert.match(expected.archiveSha256,digest);
  assert.equal(v.testedCommit,expected.commit);
  assert.equal(v.tree,expected.tree);
  assert.equal(v.archiveSha256,expected.archiveSha256);
  assert.equal(v.nodeVersion,panelOnly?'v22.24.0':'v24.22.3');
  assert.equal(v.productionApproved,false);
  assert.equal(v.approvalTransport,'fixture');
  assert.equal(v.gitTransport,transport);
  return {format:'radius2-isolated-vm-acceptance-v1',repository,
    initialBaseline,baselineCommit:baseline,panelOnlyUpgrade:panelOnly,testedCommit:expected.commit,
    tree:expected.tree,archiveSha256:expected.archiveSha256,nodeVersion:v.nodeVersion,
    isolatedVmAcceptance:true,canonicalMainQualified:canonical,productionApproved:false,
    approvalEligible:false,approvalTransport:'fixture',gitTransport:transport,
    remaining:[...(canonical?[]:['all required CI gates on current head','qualified exact canonical main release']),
      'actual host readiness and backup','Debian and RouterOS field qualification',
      'separate verified release publication']};
}

async function main() {
  const [input,output,mode="independent-full"]=process.argv.slice(2);
  assert.ok(input && output);
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.GITHUB_REPOSITORY,repository);
  assert.match(process.env.GITHUB_SHA,sha);
  assert.match(process.env.GITHUB_RUN_ID,/^[0-9]+$/);
  const git=args=>execFileSync('git',args,{encoding:'utf8',timeout:30000}).trim();
  if (mode.startsWith('canonical-')) {
    assert.equal(process.env.GITHUB_REF,'refs/heads/main');
    assert.ok(['push','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME));
    execFileSync('bash',['-c','source frontend/vps-install/safe-update/lab-canonical-main.sh; canonical_main_identity "$PWD"'],{stdio:'inherit',timeout:60000});
  }
  const commit=git(['rev-parse','HEAD']);
  assert.equal(commit,process.env.GITHUB_SHA);
  assert.notEqual(commit,workerBaseline);
  git(['merge-base','--is-ancestor',initialBaseline,workerBaseline]);
  git(['merge-base','--is-ancestor',workerBaseline,commit]);
  const tree=git(['rev-parse',commit+'^{tree}']);
  const hash=createHash('sha256');
  const child=spawn('git',['archive','--format=tar',commit],{stdio:['ignore','pipe','inherit']});
  const closed=once(child,'close');
  for await(const chunk of child.stdout)hash.update(chunk);
  const [code]=await closed;
  assert.equal(code,0);
  const report=validateIndependentEvidence(JSON.parse(readFileSync(input,'utf8')),
    {commit,tree,archiveSha256:hash.digest('hex')},mode);
  writeFileSync(output,JSON.stringify({...report,ciHead:commit,ciRunId:process.env.GITHUB_RUN_ID},null,2)+'\n',{flag:'wx'});
  console.log('PASS: exact independent VM-tested CI identity and archive verified; NOT a server-approved asset.');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
