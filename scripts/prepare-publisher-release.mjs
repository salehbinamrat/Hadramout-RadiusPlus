// Local, unsigned input to OpenSSL. Never reads a private key, publishes or changes a Git ref.
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {FULL_SHA,SHA256,SERVER_ORIGIN,SERVER_REPOSITORY,isUpgrade,releaseMessage} from '../backend/src/server/server-update-policy.ts';
import {archiveInfo,checkRepository,git,read} from './publisher-repository.mjs';

let stage='بصمة التثبيت وقبول المختبر للإيداع المستهدف';
try {
  const [base,flag,commit,pin,notesPath,work]=process.argv.slice(2);
  if(process.argv.length!==8 || !FULL_SHA.test(base) || !FULL_SHA.test(commit) ||
     !['--lab-accepted','--airmax-24-to-25-lab-accepted'].includes(flag) || !SHA256.test(pin) || process.platform!=='linux') throw Error();
  stage='نسخة main النظيفة المطابقة لإيداع المختبر';
  if(git(['remote','get-url','--all','origin'])!==SERVER_ORIGIN ||
     git(['symbolic-ref','--short','HEAD'])!=='main' ||
     git(['rev-parse','HEAD'])!==commit || git(['rev-parse','refs/remotes/origin/main'])!==commit ||
     git(['status','--porcelain','--untracked-files=all','--ignored=matching'])) throw Error();
  stage='رقم الإصدار الأعلى وملاحظات النشر';
  const notes=read(notesPath,8192).trim();
  const fromVersion=git(['show',base+':VERSION']);
  const version=git(['show',commit+':VERSION']);
  if(!isUpgrade(fromVersion,version) || !notes || notes.length>2000 || notes.includes('\uFFFD') ||
     /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|-----BEGIN .*PRIVATE KEY-----/.test(notes)) throw Error();
  const target={repository:SERVER_REPOSITORY,branch:'main',commit,tree:git(['rev-parse',commit+'^{tree}']),
    fromVersion,version,platform:process.platform+'-'+process.arch,schemaPolicy:flag==='--airmax-24-to-25-lab-accepted'?'airmax-24-to-25':'unchanged',labAccepted:true,
    keyId:pin.slice(0,24),expiresAt:new Date(Date.now()+7*86400000).toISOString(),notes};
  checkRepository(base,target,s=>{stage=s;});
  stage='تطابق إصدارات تطبيقات الجوال الخمسة';
  for(const app of ['admin','agent','collector','customer','technician']){
    const spec=git(['show',commit+':mobile/'+app+'_app/pubspec.yaml']);
    if(spec.match(/^version:\s*([\d.]+)\+\d+\s*$/m)?.[1]!==version) throw Error();
  }
  stage='أرشيف الإصدار ورسالة التوقيع';
  const release={...target,...await archiveInfo(commit)};
  const opts={flag:'wx',mode:0o600};
  writeFileSync(join(work,'unsigned.json'),JSON.stringify(release),opts);
  writeFileSync(join(work,'message'),releaseMessage(release),opts);
  console.log('إصدار للنشر بعد مراجعة المالك',fromVersion,'→',version,target.platform);
  console.log('SCHEMA POLICY',target.schemaPolicy);
  console.log('BASE',base,'TARGET',commit);
  console.log('ARCHIVE_SHA256',release.archiveSha256,'BYTES',release.archiveSize);
  console.log('PUBLISHER_SHA256',pin,'EXPIRES',target.expiresAt);
  console.log('ملاحظات النشر',JSON.stringify(notes));
} catch {
  console.error('توقف إعداد البيان عند خطوة '+stage);
  process.exitCode=1;
}
