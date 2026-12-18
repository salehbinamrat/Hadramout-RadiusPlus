// CI acceptance evidence only. Never generate a server-approved manifest.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
const [input,output]=process.argv.slice(2);
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.match(process.env.GITHUB_SHA,/^[a-f0-9]{40}$/);
assert.match(process.env.GITHUB_RUN_ID,/^[0-9]+$/);
const v=JSON.parse(readFileSync(input,'utf8'));
const mode=process.argv[4]||'legacy';
assert.ok(['legacy','current-host'].includes(mode));
const expected=mode==='current-host'?'f60bb83f51360eeedb711c43bfbec4a3f885ae9f':'2c24ca2490471ad76e6a59f80472c0f14aaafd84';
const expectedTree=mode==='current-host'?'59c680bb0d80b0909372ab9cafd7f1c4ec6d0531':'aea2eeafa9b83c00b16394891dee5a1e9ebb1e97';
if(mode==='current-host'){
  assert.equal(v.baselineCommit,'c1c75d94aa2f25acd2f2414c9eb381040a3c5414');
  assert.equal(v.nodeVersion,'v22.24.0');
}
assert.equal(v.format,'hadramout-vm-evidence-v1');
assert.equal(v.testedCommit,expected);
assert.equal(v.tree,expectedTree);
assert.equal(v.productionApproved,false);
assert.equal(v.approvalTransport,'fixture');
assert.match(v.archiveSha256,/^[a-f0-9]{64}$/);
const git=(args)=>execFileSync('git',args,{encoding:'utf8',timeout:30000}).trim();
git(['merge-base','--is-ancestor',expected,'HEAD']);
assert.equal(git(['rev-parse',expected+'^{tree}']),expectedTree);
const hash=createHash('sha256');
const child=spawn('git',['archive','--format=tar',expected],{stdio:['ignore','pipe','inherit']});
for await(const chunk of child.stdout)hash.update(chunk);
const code=await new Promise((resolve,reject)=>{child.on('close',resolve);child.on('error',reject);});
assert.equal(code,0);
assert.equal(hash.digest('hex'),v.archiveSha256);
const report={format:'hadramout-release-candidate-report-v1',repository:'salehbinamrat/Hadramout-Radius2',testedCommit:expected,...(mode==='current-host'?{baselineCommit:v.baselineCommit,nodeVersion:v.nodeVersion,panelOnlyUpgrade:true}:{}),tree:expectedTree,archiveSha256:v.archiveSha256,ciHead:process.env.GITHUB_SHA,ciRunId:process.env.GITHUB_RUN_ID,ciAcceptance:true,productionApproved:false,approvalTransport:'fixture',remaining:['independent actual host readiness','owner approval and separately verified GitHub release publication']};
writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log('PASS: prerequisite jobs succeeded; independent archive digest matches exact VM-tested main candidate. No production approval created.');
