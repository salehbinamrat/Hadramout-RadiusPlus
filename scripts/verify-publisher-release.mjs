// Read-only. Run in a reviewed checkout with a freshly fetched origin/main.
// This neither signs a release nor certifies a deployment lab.
import {FULL_SHA,verifySignedRelease} from '../backend/src/server/server-update-policy.ts';
import {read,checkRepository,archiveInfo} from './publisher-repository.mjs';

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
  checkRepository(base,release,s=>{stage=s;});
  stage='مقاس أرشيف Git وبصمته';
  const actual=await archiveInfo(release.commit,release.archiveSize);
  if(actual.archiveSize!==release.archiveSize || actual.archiveSha256!==release.archiveSha256) throw Error();
  console.log('نجح الفحص المحلي للبيان والأرشيف فقط',release.fromVersion,'->',release.version,release.commit);
} catch {
  console.error('توقّف فحص الإصدار عند الخطوة التالية — '+stage);
  process.exitCode=1;
}
