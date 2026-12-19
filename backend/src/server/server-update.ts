import 'server-only';
import { execFileSync } from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { readFileSync,mkdtempSync,rmSync } from 'node:fs';
import { getAppDir,getAppVersion } from '@/server/app-version';
import { isHadramoutOrigin } from '@/server/update-source';
import { fetchServerApproval, verifyApprovedHistory, readSupervisorStatus, FULL_SHA,SERVER_ORIGIN,publicUpdateStatus } from '@/server/server-update-policy';

import { routineUpgrade, updateReadiness } from '@/server/update-readiness';
export { REQUEST_COMMAND } from '@/server/update-readiness';
export function readServerUpdateStatus() {
  return readSupervisorStatus(() => readFileSync('/var/lib/hadramout-update/status.json','utf8'));
}
export async function readApprovedUpdate() {
  const cwd = getAppDir();
  const installedVersion=getAppVersion(cwd);
  let scratch='';
  // Do not update the installed repository, FETCH_HEAD, hooks or remotes during discovery.
  const git = (args:string[]) => execFileSync('git',['-c','core.hooksPath=/dev/null','-c','http.followRedirects=false',...args],
    {cwd:scratch||cwd,timeout:15000,stdio:'pipe',env:{NODE_ENV:process.env.NODE_ENV,PATH:process.env.PATH,GIT_TERMINAL_PROMPT:'0',
     GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_ALLOW_PROTOCOL:'https'}}).toString().trim();
  let localCommit='unknown',mainCommit='unknown';
  let source = false;
  const readiness = () => updateReadiness(localCommit, source, process.env.NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT);
  const unavailable = (reason:string) => ({installedVersion,localCommit,mainCommit,remoteCommit:'unknown',hasUpdate:false,behindCount:0,approval:null,...readiness(),reason,commits:[] as {hash:string;date:string;author:string;subject:string}[]});
  let failureStage:'local'|'origin'|'fetch'|'main'|'approval'|'history'='local';
  try {
    localCommit=git(['rev-parse','HEAD']);
    failureStage='origin';
    if (!FULL_SHA.test(localCommit)||!isHadramoutOrigin(git(['remote','get-url','--all','origin']))) return unavailable('مصدر التثبيت غير معتمد.');
    source = true;
    const { checks, ready } = readiness();
    failureStage='fetch';
    if (!checks.publisher) {
      // A fresh installation needs only the main reference until a trust key has been provisioned.
      const ref = git(['ls-remote','--exit-code',SERVER_ORIGIN,'refs/heads/main']);
      const match = /^([a-f0-9]{40})\s+refs\/heads\/main$/.exec(ref);
      if (!match) return unavailable('تعذّر إثبات بصمة main.');
      mainCommit = match[1];
      return unavailable('يلزم تثبيت مفتاح التحقق العام المعتمد للناشر على الخادم.');
    }
    scratch=mkdtempSync(join(tmpdir(),'hadramout-offer-'));
    git(['init','--bare','--quiet']);
    git(['fetch','--quiet','--no-tags','--no-recurse-submodules',SERVER_ORIGIN,'refs/heads/main:refs/remotes/origin/main']);
    failureStage='main';
    mainCommit=git(['rev-parse','refs/remotes/origin/main']);
    if(!FULL_SHA.test(mainCommit)){mainCommit='unknown';return unavailable('تعذر إثبات بصمة main.');}
    failureStage='approval';
    const approval=await fetchServerApproval();
    if (!approval) return unavailable('تعذر إثبات اعتماد الإصدار. راجع مفتاح الناشر وصلاحية التوقيع واتصال الخادم.');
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
    if (!routineUpgrade(git,localCommit,approval.commit)) {
      return unavailable('يتضمن الإصدار تغييرًا في قاعدة البيانات أو إعدادات RADIUS أو مشرف التحديث. يلزم إجراء صيانة مستقل.');
    }
    const behindCount=Number(git(['rev-list','--count',localCommit+'..'+approval.commit]));
    if (!Number.isSafeInteger(behindCount)||behindCount<1) return unavailable('تعذر التحقق من التغييرات.');
    const commits=git(['log','-n','100','--format=%h%x09%ci%x09%an%x09%s',localCommit+'..'+approval.commit]).split('\n').filter(Boolean).map(line=>{
      const [hash,date,author,...subject]=line.split('\t');return {hash,date,author,subject:subject.join(' ')};
    });
    return {installedVersion,localCommit,mainCommit,remoteCommit:approval.commit,hasUpdate:true,behindCount,approval,ready,checks,reason:ready?'':'أكمل متطلبات التحديث الموضحة في اللوحة.',commits};
  } catch {
    const reasons={local:'تعذّرت قراءة بصمة Git المحلية. تحقّق من أن التثبيت تم من نسخة Git كاملة.',origin:'تعذر قراءة مصدر Git المحلي.',fetch:'تعذر جلب main من المستودع الرسمي. تحقق من اتصال الخادم وصلاحيات حساب الخدمة.',main:'تعذر إثبات بصمة main.',approval:'تعذر التحقق من الإصدار المعتمد.',history:'تعذر التحقق من تاريخ الترقية.'};
    return unavailable(reasons[failureStage]);
  } finally {
    if(scratch)rmSync(scratch,{recursive:true,force:true});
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
