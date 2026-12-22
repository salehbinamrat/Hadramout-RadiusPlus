// File and policy rehearsal only. Never runs services, reads operator data or approves a release.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {git, archiveInfo} from './publisher-repository.mjs';
import {preserveJobs} from './preserve-print-jobs.mjs';
import {routineUpgrade} from '../backend/src/server/update-readiness.ts';
import {FULL_SHA,isUpgrade,safeReleaseTree,verifyApprovedHistory} from '../backend/src/server/server-update-policy.ts';

const base=process.argv[2], commit=git(['rev-parse','HEAD']);
assert.match(base,FULL_SHA);
const version=git(['show',commit+':VERSION']), from=git(['show',base+':VERSION']);
assert.ok(verifyApprovedHistory(git,base,commit,{commit,tree:git(['rev-parse',commit+'^{tree}'])}));
assert.ok(safeReleaseTree(git(['ls-tree','-rz',commit])));
if (from===version) {
  console.log('Same version, ineligible for panel upgrade');
  process.exit(0);
}
assert.ok(isUpgrade(from,version));
assert.ok(routineUpgrade(git,base,commit),'Protected changes require separate qualification');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'radiusplus-switch-'));
try {
  const app=path.join(tmp,'app'), stage=path.join(tmp,'stage'), previous=path.join(tmp,'previous');
  for (const [revision,dir] of [[base,app],[commit,stage]]) {
    fs.mkdirSync(dir);
    const file=dir+'.tar';
    execFileSync('git',['archive','--format=tar','--output='+file,revision]);
    execFileSync('tar',['-xf',file,'-C',dir]);
  }
  const store=path.join(tmp,'print-jobs'), legacy=path.join(app,'backend/.runtime-data/print-jobs');
  fs.mkdirSync(store,{mode:0o700});
  fs.mkdirSync(legacy,{recursive:true});
  const job={id:'pj_0123456789abcdef',snapshotCodes:['0001'],chunks:[{status:'pending'}]};
  const name=job.id+'.json', source=path.join(legacy,name);
  fs.writeFileSync(source,JSON.stringify(job));
  assert.equal(preserveJobs(app,store),1);
  assert.equal(preserveJobs(app,store),0);
  fs.writeFileSync(source,JSON.stringify({...job,chunks:[]}));
  assert.throws(()=>preserveJobs(app,store),/conflict/);
  fs.symlinkSync(source,path.join(legacy,'pj_123456789abcdef0.json'));
  assert.throws(()=>preserveJobs(app,store));
  const swap=path.join(tmp,'swap.sh');
  fs.copyFileSync(path.join(app,'frontend/vps-install/safe-update/swap-dirs.sh'),swap);
  for(const [action,expected] of [['apply',version],['restore',from],['restore',from]]) {
    execFileSync('bash',[swap,action,app,stage,previous]);
    assert.equal(fs.readFileSync(path.join(app,'VERSION'),'utf8').trim(),expected);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store,name))),job);
    assert.equal(fs.statSync(path.join(store,name)).mode&0o777,0o600);
  }
  console.log('Switch and repeatable recovery passed',from,version,await archiveInfo(commit));
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }
