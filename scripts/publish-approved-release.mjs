// Run outside the application, as the repository owner. Only public, signed data
// is sent to GitHub. The installed supervisor independently repeats verification.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {APPROVAL_TAG, FULL_SHA, MANIFEST_NAME, SERVER_REPOSITORY, verifyApprovalAsset,
  verifySignedRelease} from '../backend/src/server/server-update-policy.ts';
import {archiveInfo,checkRepository,read} from './publisher-repository.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const requireState = (ok,message) => { if (!ok) throw Error(message); };
const repository = 'repos/'+SERVER_REPOSITORY+'/';
const releasePath = 'releases/tags/'+APPROVAL_TAG;
const tagPath = 'git/ref/tags/'+APPROVAL_TAG;
const workflow = 'canonical-main-qualification.yml';

function gh(args,input) {
  return execFileSync('gh',args,{input,encoding:'utf8',stdio:['pipe','pipe','pipe'],
    maxBuffer:8*1024*1024,timeout:60000,env:{...process.env,GH_HOST:'github.com',GH_PROMPT_DISABLED:'1'}});
}
export const github = {
  api(path,method='GET',body) {
    try {
      const args=['api','--hostname','github.com','--method',method,repository+path];
      if(body) args.push('--input','-');
      return JSON.parse(gh(args,body && JSON.stringify(body)));
    } catch(e) {
      // Only these two reads may return a legitimate absence.
      if (method==='GET' && [tagPath,releasePath].includes(path) &&
          /\(HTTP 404\)/.test(String(e.stderr))) return null;
      throw Error('تعذّر طلب GitHub '+method+' '+path+' — راجع الاتصال وصلاحيات gh وحماية الوسوم.');
    }
  },
  upload(name,bytes) {
    const dir=mkdtempSync(join(tmpdir(),'radiusplus-release-'));
    try {
      const path=join(dir,name);
      writeFileSync(path,bytes,{mode:0o600,flag:'wx'});
      gh(['release','upload',APPROVAL_TAG,path,'--repo','github.com/'+SERVER_REPOSITORY]);
    } catch { throw Error('تعذّر رفع البيان التجريبي. أعد فحص الحالة قبل استئناف النشر.'); }
    finally { rmSync(dir,{recursive:true,force:true}); }
  }
};

export function qualify(api,target) {
  requireState(FULL_SHA.test(target),'بصمة الهدف غير صالحة');
  const ref=api('git/ref/heads/main').object;
  requireState(ref.type==='commit' && ref.sha===target,'تغيّر main بعد اعتماد التعديل');
  const run=api('actions/workflows/'+workflow+'/runs?head_sha='+target+'&branch=main').workflow_runs[0];
  requireState(run?.head_sha===target && run.head_branch==='main' &&
    run.path==='.github/workflows/'+workflow && ['push','workflow_dispatch'].includes(run.event) &&
    run.status==='completed' && run.conclusion==='success','لم ينجح تأهيل main للإيداع المطلوب');
  const checks=api('commits/'+target+'/check-runs?per_page=100');
  requireState(checks.total_count===checks.check_runs.length &&
    checks.check_runs.every(j=>j.head_sha===target && j.status==='completed' && ['success','skipped'].includes(j.conclusion)) &&
    checks.check_runs.some(j=>j.name==='radiusplus-main' && j.app?.slug==='github-actions' &&
      j.conclusion==='success' && j.details_url?.startsWith('https://github.com/'+SERVER_REPOSITORY+'/actions/runs/'+run.id+'/job/')),
    'بعض فحوص الإيداع فاشلة أو معلّقة أو لم يتأكد نجاح تأهيل الخادم');
}

function tag(api) {
  const ref=api(tagPath);
  if(ref===null) return null;
  requireState(ref.object?.type==='commit' && FULL_SHA.test(ref.object.sha),'يلزم وسم اعتماد بسيط يشير إلى إيداع');
  return ref.object.sha;
}
function current(api) {
  const release=api(releasePath);
  if (release===null) return null;
  requireState(release.tag_name===APPROVAL_TAG && release.target_commitish==='main' &&
    release.draft===false && release.prerelease===false && release.published_at && release.immutable!==true &&
    Array.isArray(release.assets),'إصدار الاعتماد محمي أو غير متوافق. راجع الإعدادات دون تجاوز الحماية.');
  return release.assets;
}
function find(assets,name) {
  const rows=assets.filter(a=>a.name===name);
  requireState(rows.length<=1 && rows.every(a=>Number.isSafeInteger(a.id) && a.id>0),'مرفق متكرر أو غير صالح');
  return rows[0];
}

// Stage the new bytes before moving a previous tag. During an interruption the
// server rejects any mismatched tag/manifest. Retrying the same file converges.
export function publish(client,base,target,bytes,write=false) {
  const {api}=client;
  requireState(FULL_SHA.test(base) && FULL_SHA.test(target) && base!==target,'بصمات غير صالحة');
  const digest='sha256:'+sha256(bytes);
  const candidate='candidate-'+digest.slice(7)+'.json';
  const valid=a=>a?.state==='uploaded' && a.size===bytes.length && a.digest===digest;
  const active=assets=>find(assets,MANIFEST_NAME);
  const matches=a=>valid(a) && verifyApprovalAsset(a,bytes)?.commit===target;
  const checkTag=expected=>requireState(tag(api)===expected,'تغيّر وسم الاعتماد أثناء النشر');
  qualify(api,target);
  const prior=tag(api);
  let assets=current(api);
  requireState(prior===null ? assets===null : prior===base || prior===target,
    'وسم الاعتماد لا يطابق النسخة المثبتة أو الهدف. راجع سجل الإصدارات.');
  requireState(assets || prior!==base,'الإصدار السابق مفقود. راجع سجل الإصدارات.');
  const old=active(assets??[]);
  if(prior===target && matches(old)) return 'ALREADY_PUBLISHED';
  const staged=find(assets??[],candidate);
  if(staged) requireState(valid(staged),'المرفق المرحلي غير مكتمل أو مختلف');
  if(!write) return 'PRECHECK_ONLY';
  if(!prior) {
    api('git/refs','POST',{ref:'refs/tags/'+APPROVAL_TAG,sha:target});
    checkTag(target);
  }
  if(!assets) {
    api('releases','POST',{tag_name:APPROVAL_TAG,target_commitish:'main',draft:false,prerelease:false,
      name:'Hadramout RadiusPlus — Server updates',make_latest:'false'});
    assets=current(api);
    requireState(assets && !active(assets),'تعذر إثبات إنشاء الإصدار');
  }
  if(!staged) client.upload(candidate,bytes);
  const uploaded=find(current(api),candidate);
  requireState(valid(uploaded),'لم تطابق بصمة GitHub البيان الموقّع');
  qualify(api,target);
  checkTag(prior??target);
  if(prior===base) api('git/refs/tags/'+APPROVAL_TAG,'PATCH',{sha:target,force:false});
  checkTag(target);
  const latest=current(api);
  requireState(active(latest)?.id===old?.id && find(latest,candidate)?.id===uploaded.id,
    'تغيّرت مرفقات الإصدار أثناء النشر');
  const rename=(id,name)=>api('releases/assets/'+id,'PATCH',{name});
  if(old) rename(old.id,'history-'+old.id+'.json');
  rename(uploaded.id,MANIFEST_NAME);
  checkTag(target);
  requireState(matches(active(current(api))),'تعذّر إثبات سلامة المرفق النهائي');
  return 'PUBLISHED';
}

export async function verifyInput(base,target,keyPath,manifestPath) {
  const pem=read(keyPath,4096);
  const bytes=Buffer.from(read(manifestPath,16384));
  const release=verifySignedRelease(JSON.parse(bytes.toString()),pem);
  requireState(/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=]+\n-----END PUBLIC KEY-----\n$/.test(pem) &&
    release && release.commit===target && release.keyId===sha256(pem).slice(0,24),
    'راجع التوقيع والمفتاح العام والإيداع والصلاحية');
  let stage;
  try { checkRepository(base,release,s=>{stage=s;}); }
  catch { throw Error('تعذّر التحقق من '+stage); }
  const archive=await archiveInfo(target,release.archiveSize);
  requireState(archive.archiveSize===release.archiveSize && archive.archiveSha256===release.archiveSha256,
    'أرشيف Git مختلف عن الإصدار الموقّع');
  return bytes;
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  try {
    const [base,target,key,manifest,flag]=process.argv.slice(2);
    requireState(process.argv.length===6 || (process.argv.length===7 && flag==='--publish'),
      'BASE_SHA TARGET_SHA PUBLIC_PEM MANIFEST [--publish]');
    const bytes=await verifyInput(base,target,key,manifest);
    console.log(publish(github,base,target,bytes,flag==='--publish'),target);
  } catch(e) {
    console.error('توقف النشر —', e instanceof SyntaxError || e.code ? 'تعذّرت قراءة ملفات الاعتماد' : e.message);
    process.exitCode=1;
  }
}
