// Read-only. Run in a reviewed checkout with a freshly fetched origin/main.
// This neither signs a release nor certifies a deployment lab.
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync} from 'node:fs';
import {once} from 'node:events';
import {FULL_SHA, safeReleaseTree, verifyApprovedHistory, verifySignedRelease} from '../backend/src/server/server-update-policy.ts';
import {routineUpgrade} from '../backend/src/server/update-readiness.ts';
import {isHadramoutOrigin} from '../backend/src/server/update-source.ts';

const flags = ['-c','core.hooksPath=/dev/null','--no-replace-objects'];
function git(args) {
  return execFileSync('git',[...flags,...args],{encoding:'utf8',maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']}).trimEnd();
}
function read(path,limit) {
  const stat=lstatSync(path);
  if(!stat.isFile() || !stat.size || stat.size>limit) throw Error();
  return readFileSync(path,'utf8');
}
async function archiveMatches({commit,archiveSize,archiveSha256}) {
  const child=spawn('git',[...flags,'archive','--format=tar',commit],{stdio:['ignore','pipe','ignore']});
  let size=0;
  const hash=createHash('sha256');
  const done=once(child,'close');
  for await (const data of child.stdout) {
    size+=data.length;
    if(size>archiveSize){child.kill();break;}
    hash.update(data);
  }
  const [exit]=await done;
  return exit===0 && size===archiveSize && hash.digest('hex')===archiveSha256;
}
function checkVersions(revision,version) {
  if (git(['show',revision+':VERSION'])!==version) throw Error();
  for (const dir of ['','backend/','frontend/','packages/shared-types/']) {
    if(JSON.parse(git(['show',revision+':'+dir+'package.json'])).version!==version) throw Error();
  }
}
let stage='أدخل بصمة التثبيت الكاملة ومسار المفتاح العام ومسار البيان الموقّع';
try {
  const [base,keyPath,manifestPath]=process.argv.slice(2);
  if(process.argv.length!==5 || !FULL_SHA.test(base)) throw Error();
  stage='ملف المفتاح العام';
  const pem=read(keyPath,4096).trim();
  if(!/^-----BEGIN PUBLIC KEY-----\s+[a-zA-Z0-9+/=\r\n]+\s+-----END PUBLIC KEY-----$/.test(pem)) throw Error();
  stage='التوقيع أو المنصة أو الصلاحية أو حقول البيان';
  const release=verifySignedRelease(JSON.parse(read(manifestPath,16384)),pem);
  if(!release) throw Error();
  stage='المستودع وتسلسل الإيداعات وبصمة الشجرة';
  if(!isHadramoutOrigin(git(['remote','get-url','--all','origin'])) ||
     git(['rev-parse','--is-shallow-repository'])!=='false' ||
     !verifyApprovedHistory(git,base,git(['rev-parse','refs/remotes/origin/main']),release)) throw Error();
  stage='أرقام النسخة الأساسية والمستهدفة';
  checkVersions(base,release.fromVersion);
  checkVersions(release.commit,release.version);
  stage='الملفات المحمية أو بنية الشجرة';
  if(!routineUpgrade(git,base,release.commit) || !safeReleaseTree(git(['ls-tree','-rz',release.commit]))) throw Error();
  stage='مقاس أرشيف Git وبصمته';
  if(!await archiveMatches(release)) throw Error();
  console.log('نجح الفحص المحلي للبيان والأرشيف فقط',release.fromVersion,'->',release.version,release.commit);
} catch {
  console.error('توقّف فحص الإصدار عند الخطوة التالية — '+stage);
  process.exitCode=1;
}
