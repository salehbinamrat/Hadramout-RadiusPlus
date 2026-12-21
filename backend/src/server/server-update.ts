import 'server-only';
import { updateStorage } from './update-storage';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { rm } from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { readFileSync,mkdtempSync } from 'node:fs';
import { getAppDir,getAppVersion } from '@/server/app-version';
import { isHadramoutOrigin } from '@/server/update-source';
import { antennaExpansion, restoreSource, fetchServerApproval, verifyApprovedHistory, readSupervisorStatus, FULL_SHA,APPROVAL_TAG,SERVER_ORIGIN,publicUpdateStatus } from '@/server/server-update-policy';

import { discoveryGitEnv, routineUpgrade, updateReadiness, parsePublishedRefs, shareDisplayReads } from '@/server/update-readiness';
export { REQUEST_COMMAND } from '@/server/update-readiness';
export function readServerUpdateStatus() {
  return readSupervisorStatus(() => readFileSync('/var/lib/hadramout-update/status.json','utf8'));
}
const run = promisify(execFile);
export const readApprovedUpdate = shareDisplayReads(discover);

async function discover() {
  const cwd = getAppDir();
  const installedVersion=getAppVersion(cwd);
  let scratch='';
  // Do not update the installed repository, FETCH_HEAD, hooks or remotes during discovery.
  const flags = ['-c','core.hooksPath=/dev/null','-c','http.followRedirects=false'];
  const options = () => ({cwd:scratch||cwd,timeout:15000,env:discoveryGitEnv(process.env),encoding:'utf8' as const});
  const command = async (args:string[]) => (await run('git',[...flags,...args],options())).stdout.trim();
  // The policy helpers use synchronous, local-only comparisons in the disposable bare repository.
  const git = (args:string[]) => execFileSync('git',[...flags,...args],{...options(),stdio:'pipe'}).trim();
  let tagPresent:boolean|null=null;
  let localCommit='unknown',mainCommit='unknown';
  let source = false;
  const storage = updateStorage();
  const readiness = () => {
    const preflight = updateReadiness(localCommit, source, process.env.NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT);
    const space = storage?.enough === true;
    return {storage, checks:{...preflight.checks,space},ready:preflight.ready && space};
  };
  const unavailable = (reason:string) => ({installedVersion,localCommit,mainCommit,tagPresent,remoteCommit:'unknown',hasUpdate:false,behindCount:0,approval:null,...readiness(),reason,commits:[] as {hash:string;date:string;author:string;subject:string}[]});
  let failureStage:'local'|'origin'|'fetch'|'main'|'approval'|'history'='local';
  try {
    localCommit=await command(['rev-parse','HEAD']);
    failureStage='origin';
    if (!FULL_SHA.test(localCommit)||!isHadramoutOrigin(await command(['remote','get-url','--all','origin']))) return unavailable('مصدر التثبيت غير معتمد.');
    source = true;
    const { checks, ready } = readiness();
    failureStage='fetch';
    const tag='refs/tags/'+APPROVAL_TAG;
    const refs = parsePublishedRefs(await command(['ls-remote','--exit-code',SERVER_ORIGIN,'refs/heads/main',tag,tag+'^{}']));
    if (!refs) return unavailable('تعذّر التحقق من بصمات المستودع.');
    mainCommit=refs.main;
    tagPresent=refs.tag!==null;
    if (!tagPresent) return unavailable('لم ينشر المالك إصدارًا بالوسم server-approved في RadiusPlus حتى الآن.');
    if (!checks.publisher) return unavailable('يلزم تثبيت مفتاح التحقق العام المعتمد للناشر على الخادم.');
    failureStage='approval';
    const approval=await fetchServerApproval();
    if (!approval) return unavailable('تعذر إثبات اعتماد الإصدار. راجع مفتاح الناشر وصلاحية التوقيع واتصال الخادم.');
    if (approval.commit!==refs.tag) return unavailable('إيداع وسم server-approved لا يطابق البيان الموقّع.');
    // Fetch history only for a signed candidate with a matching tag.
    failureStage='fetch';
    scratch=mkdtempSync(join(tmpdir(),'hadramout-offer-'));
    await command(['init','--bare','--quiet']);
    // Discovery needs ancestry, trees and small version files. The privileged
    // worker still clones and hashes the entire approved archive independently.
    await command(['fetch','--quiet','--no-tags','--filter=blob:limit=131072','--no-recurse-submodules',SERVER_ORIGIN,'refs/heads/main:refs/remotes/origin/main']);
    failureStage='main';
    if (await command(['rev-parse','refs/remotes/origin/main'])!==mainCommit)
      return unavailable('تغيّر فرع main أثناء الفحص. أعد المحاولة.');
    failureStage='history';
    if(git(['show',approval.commit+':VERSION'])!==approval.version ||
       JSON.parse(git(['show',approval.commit+':package.json'])).version!==approval.version)
      return unavailable('لا يطابق رقم الإصدار بيانات الناشر.');
    if (localCommit===approval.commit) {
      if(installedVersion!==approval.version)return unavailable('تعارض مع الإصدار المثبت.');
      git(['merge-base','--is-ancestor',approval.commit,mainCommit]);
      if(git(['rev-parse',approval.commit+'^{tree}'])!==approval.tree)return unavailable('تعذر إثبات الإصدار المثبت.');
      return {...unavailable('الإصدار المعتمد مثبت.'),remoteCommit:approval.commit};
    }
    if(approval.fromVersion!==installedVersion)return unavailable('الإصدار المتاح غير متوافق مع النسخة المثبتة.');
    if (!verifyApprovedHistory(git,localCommit,mainCommit,approval)) return unavailable('مسار الترقية غير متوافق مع main.');
    const maintenance=approval.schemaPolicy==='airmax-24-to-25';
    if (maintenance ? !antennaExpansion(git,localCommit,approval.commit) : !routineUpgrade(git,localCommit,approval.commit)) {
      return unavailable('يتضمن الإصدار تغييرًا في قاعدة البيانات أو إعدادات RADIUS أو مشرف التحديث. يلزم إجراء صيانة مستقل.');
    }
    const restored=restoreSource(git,localCommit,approval);
    if(maintenance || restored){
      // Require the separately provisioned verifier. Never bootstrap from a panel request.
      const lib='/usr/local/lib/hadramout-update/';
      for(const [file,sourceFile] of [
        ['worker.sh','frontend/vps-install/safe-update/worker.sh'],
        ['db-backup-verify.sh','frontend/vps-install/safe-update/db-backup-verify.sh'],
        ['verify-approval.mjs','frontend/vps-install/safe-update/verify-approval.mjs'],
        ['verify-deployment.sh','frontend/vps-install/safe-update/verify-deployment.sh'],
        ['verify-recovery.sh','frontend/vps-install/safe-update/verify-recovery.sh'],
        ['server-update-policy.ts','backend/src/server/server-update-policy.ts'],
        ['migrations-v24.json','deploy/migrations-v24.json'],
        ['check-migration-history.mjs','deploy/check-migration-history.mjs'],
      ]){
        if(!checks.supervisor||readFileSync(lib+file,'utf8').trim()!==git(['show',approval.commit+':'+sourceFile]))
          return unavailable('يلزم تجهيز مشرف الصيانة المطابق للإصدار المعتمد وإثبات الاستعادة بعد الإقلاع.');
      }
    }
    const behindCount=Number(await command(['rev-list','--count',localCommit+'..'+approval.commit]));
    if (!Number.isSafeInteger(behindCount)||behindCount<1) return unavailable('تعذر التحقق من التغييرات.');
    const commits=(await command(['log','-n','100','--format=%h%x09%ci%x09%an%x09%s',localCommit+'..'+approval.commit])).split('\n').filter(Boolean).map(line=>{
      const [hash,date,author,...subject]=line.split('\t');return {hash,date,author,subject:subject.join(' ')};
    });
    return {installedVersion,localCommit,mainCommit,tagPresent,remoteCommit:approval.commit,hasUpdate:true,behindCount,approval,restored,storage,ready,checks,reason:ready?'':'أكمل متطلبات التحديث الموضحة في اللوحة.',commits};
  } catch (error) {
    if (failureStage === 'fetch') {
      // Never return Git output, paths, proxy credentials or headers to the browser.
      const problem = error as { killed?:boolean; stderr?: string };
      const reason = problem.stderr ?? '';
      if (problem.killed || /timed out|timeout/i.test(reason))
        return unavailable('انتهت مهلة اتصال الخادم بـ GitHub. تحقّق من جودة الاتصال وأعد الفحص.');
      if (/could not resolve|name resolution/i.test(reason))
        return unavailable('تعذّر حل اسم GitHub أو الوكيل. راجع إعدادات DNS على الخادم.');
      if (/certificate|SSL|TLS/i.test(reason))
        return unavailable('تعذّر التحقق من اتصال HTTPS. راجع ساعة الخادم وشهادات الثقة.');
      if (/permission denied|dubious ownership/i.test(reason))
        return unavailable('تحقّق من ملكية مجلد التطبيق وصلاحيات حساب الخدمة لقراءة Git.');
    }
    const reasons={local:'تعذّرت قراءة بصمة Git المحلية. تحقّق من أن التثبيت تم من نسخة Git كاملة.',origin:'تعذر قراءة مصدر Git المحلي.',fetch:'تعذر جلب main من المستودع الرسمي. تحقق من اتصال الخادم وصلاحيات حساب الخدمة.',main:'تعذر إثبات بصمة main.',approval:'تعذر التحقق من الإصدار المعتمد.',history:'تعذر التحقق من تاريخ الترقية.'};
    return unavailable(reasons[failureStage]);
  } finally {
    if(scratch)await rm(scratch,{recursive:true,force:true});
  }
}

export function readUpdateHistory() {
  try {
    const rows=JSON.parse(readFileSync('/var/lib/hadramout-update/history.json','utf8'));
    if(!Array.isArray(rows)||rows.length>20)throw Error('bad journal');
    return rows.map(publicUpdateStatus);
  } catch(e) {
    return (e as NodeJS.ErrnoException).code==='ENOENT'?[]:null;
  }
}
