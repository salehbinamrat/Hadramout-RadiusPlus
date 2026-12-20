import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync} from 'node:fs';
import {once} from 'node:events';
import {antennaExpansion,restoreSource,FULL_SHA, safeReleaseTree, verifyApprovedHistory} from '../backend/src/server/server-update-policy.ts';
import {routineUpgrade} from '../backend/src/server/update-readiness.ts';
import {isHadramoutOrigin} from '../backend/src/server/update-source.ts';

const flags = ['-c','core.hooksPath=/dev/null','--no-replace-objects'];
export function git(args) {
  return execFileSync('git',[...flags,...args],{encoding:'utf8',maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']}).trimEnd();
}
export function read(path,limit) {
  const stat=lstatSync(path);
  if(!stat.isFile() || !stat.size || stat.size>limit) throw Error();
  return readFileSync(path,'utf8');
}
export async function archiveInfo(commit,limit=256*1024*1024) {
  if(!FULL_SHA.test(commit)) throw Error();
  const child=spawn('git',[...flags,'archive','--format=tar',commit],{stdio:['ignore','pipe','ignore']});
  let size=0;
  const hash=createHash('sha256');
  const done=once(child,'close');
  for await (const data of child.stdout) {
    size+=data.length;
    if(size>limit){child.kill();break;}
    hash.update(data);
  }
  const [exit]=await done;
  if(exit!==0 || size<1 || size>limit) throw Error();
  return {archiveSize:size, archiveSha256:hash.digest('hex')};
}
function checkVersions(revision,version) {
  if (git(['show',revision+':VERSION'])!==version) throw Error();
  for (const dir of ['','backend/','frontend/','packages/shared-types/']) {
    if(JSON.parse(git(['show',revision+':'+dir+'package.json'])).version!==version) throw Error();
  }
}

// Both operations must enforce the same history, version, tree and protected-path checks.
export function checkRepository(base,release,onStage) {
  onStage('المستودع وتسلسل الإيداعات وبصمة الشجرة');
  if(!isHadramoutOrigin(git(['remote','get-url','--all','origin'])) ||
     git(['rev-parse','--is-shallow-repository'])!=='false' ||
     !verifyApprovedHistory(git,base,git(['rev-parse','refs/remotes/origin/main']),release)) throw Error();
  onStage('أرقام النسخة الأساسية والمستهدفة');
  checkVersions(base,release.fromVersion);
  checkVersions(release.commit,release.version);
  onStage('الملفات المحمية أو بنية الشجرة');
  const compatible=release.schemaPolicy==='airmax-24-to-25'?antennaExpansion(git,base,release.commit):
    release.schemaPolicy==='unchanged'&&routineUpgrade(git,base,release.commit);
  restoreSource(git,base,release);
  if(!compatible || !safeReleaseTree(git(['ls-tree','-rz',release.commit]))) throw Error();
}
