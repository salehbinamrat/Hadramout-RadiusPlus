import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { canConfirmUpdate, validUpdatePanelStatus, validUpdateOffer, installedUpdateCommit } from '../../frontend/src/lib/server-update-panel-status.ts';
import { createHash } from 'node:crypto';
import { parseServerApproval,verifyApprovalAsset,matchesApproval,verifyApprovedHistory,publicUpdateStatus,SERVER_REPOSITORY } from '../src/server/server-update-policy.ts';
import { HADRAMOUT_REPO, isHadramoutOrigin, apkGithubBase, gitUpdateStatus, selectApkAsset } from '../src/server/update-source.ts';

test('origin allowlist matches independent HTTPS and SSH forms only', () => {
  for (const url of ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/']) {
    assert.equal(isHadramoutOrigin(url + HADRAMOUT_REPO), true);
    assert.equal(isHadramoutOrigin(url + HADRAMOUT_REPO + '.git'), true);
  }
  for (const url of ['', 'https://github.com/s4lfanet/salfanet-radius', 'https://github.com/' + HADRAMOUT_REPO + '-other', 'https://github.com/' + HADRAMOUT_REPO + '\nhttps://other.test/repo']) assert.equal(isHadramoutOrigin(url), false);
});
test('APK repository defaults to Hadramout; foreign overrides are rejected', () => {
  const expected = 'https://github.com/' + HADRAMOUT_REPO + '/releases/download/apk-latest';
  for (const value of [undefined, '', HADRAMOUT_REPO]) assert.equal(apkGithubBase(value), expected);
  for (const value of ['s4lfanet/salfanet-radius', '../other', HADRAMOUT_REPO + '?x=1']) assert.equal(apkGithubBase(value), null);
});
const local = 'a'.repeat(40);
const remote = 'b'.repeat(40);
function fakeGit({ origin = 'https://github.com/' + HADRAMOUT_REPO + '.git', head = remote, count = '2', diverged = false, offline = false } = {}) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    switch (args[0]) {
      case 'remote': return origin;
      case 'fetch': if (offline) throw Error('offline'); return '';
      case 'rev-parse': return head;
      case 'rev-list': return count;
      case 'merge-base': if (diverged) throw Error('diverged'); return '';
      default: throw Error('unexpected git operation');
    }
  };
  return { calls, run };
}
test('foreign origin causes no network request', () => {
  const g = fakeGit({ origin: 'https://github.com/s4lfanet/salfanet-radius.git' });
  assert.equal(gitUpdateStatus(g.run, local).remoteCommit, 'unknown');
  assert.equal(g.calls.length, 1);
});
test('only a fast-forward main update is advertised', () => {
  const g = fakeGit();
  assert.deepEqual(gitUpdateStatus(g.run, local), { remoteCommit: remote, hasUpdate: true, behindCount: 2 });
  assert.deepEqual(g.calls[1], ['fetch', '--quiet', 'origin', 'refs/heads/main:refs/remotes/origin/main']);
  for (const options of [{ head: local }, { count: '0' }, { diverged: true }, { offline: true }, { count: 'NaN' }]) {
    assert.equal(gitUpdateStatus(fakeGit(options).run, local).hasUpdate, false);
  }
});
test('APK must match exact role and ABI and have a valid version and size', () => {
  const entry = { name: 'salfanet-admin-arm64-v8a.apk', versionCode: 42, size: 100 };
  const manifest = { files: { 'arm64-v8a': entry } };
  assert.deepEqual(selectApkAsset(manifest, 'admin'), entry);
  assert.equal(selectApkAsset(manifest, 'customer'), null);
  assert.equal(selectApkAsset(manifest, 'admin', 'x86_64'), null);
  assert.equal(selectApkAsset(manifest, 'admin', '__proto__'), null);
  for (const bad of [{ ...entry, name: 'salfanet-agent-arm64-v8a.apk' }, { ...entry, name: '../salfanet-admin-arm64-v8a.apk' }, { ...entry, versionCode: 0 }, { ...entry, versionCode: '42' }, { ...entry, size: -1 }]) {
    assert.equal(selectApkAsset({ files: { 'arm64-v8a': bad } }, 'admin'), null);
  }
});
test('production call sites use shared policies', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const info = read('../src/app/api/admin/system/info/route.ts');
  const apk = read('../src/server/services/apk-release.service.ts');
  assert.match(info, /panelOffer\(req\)/);
  assert.match(read('../src/app/api/admin/system/changelog/route.ts'), /panelOffer\(req, true\)/);
  assert.match(read('../src/server/panel-offer.ts'), /readApprovedUpdate\(fresh\)/);
  assert.doesNotMatch(info, /origin\/master|fetch origin master/);
  assert.match(apk, /apkGithubBase\(process\.env\.APK_GITHUB_REPO\)/);
  assert.match(apk, /selectApkAsset\(manifest, target, abi\)/);
  assert.doesNotMatch(apk, /s4lfanet\/salfanet-radius/);
});

const approved = {repository:SERVER_REPOSITORY,branch:'main',commit:'b'.repeat(40),tree:'c'.repeat(40),archiveSha256:'d'.repeat(64),schemaPolicy:'unchanged',labAccepted:true};
test('server release requires approved main and exact digest',()=>{
  assert.deepEqual(parseServerApproval(approved),approved);
  for(const bad of [{...approved,repository:'s4lfanet/salfanet-radius'},{...approved,branch:'master'},{...approved,labAccepted:false},{...approved,commit:'b123'},{...approved,schemaPolicy:'unsafe'}])assert.equal(parseServerApproval(bad),null);
  const bytes=Buffer.from(JSON.stringify(approved));
  const metadata={name:'hadramout-server-update.json',browser_download_url:'https://github.com/'+SERVER_REPOSITORY+'/releases/download/server-approved/hadramout-server-update.json',size:bytes.length,digest:'sha256:'+createHash('sha256').update(bytes).digest('hex')};
  assert.deepEqual(verifyApprovalAsset(metadata,bytes),approved);
  assert.equal(verifyApprovalAsset({...metadata,digest:'sha256:'+'0'.repeat(64)},bytes),null);
  assert.equal(verifyApprovalAsset({...metadata,browser_download_url:'https://other.example/manifest'},bytes),null);
  assert.equal(verifyApprovalAsset(metadata,Buffer.from('tampered')),null);
  assert.equal(matchesApproval(approved,approved.commit,approved.archiveSha256),true);
  assert.equal(matchesApproval(approved,'a'.repeat(40),approved.archiveSha256),false);
  assert.equal(matchesApproval(approved,approved.commit,'f'.repeat(64)),false);
});
test('approved history rejects divergence and wrong tree',()=>{
  const calls=[];
  const git=args=>{calls.push(args);return args[0]==='rev-parse'?approved.tree:'';};
  assert.equal(verifyApprovedHistory(git,local,'e'.repeat(40),approved),true);
  assert.deepEqual(calls[0],['merge-base','--is-ancestor',approved.commit,'e'.repeat(40)]);
  assert.deepEqual(calls[1],['merge-base','--is-ancestor',local,approved.commit]);
  assert.equal(verifyApprovedHistory(()=>{throw Error('diverged')},local,remote,approved),false);
  assert.equal(verifyApprovedHistory(()=> 'f'.repeat(40),local,remote,approved),false);
});
test('status never exposes raw log or claims success before verified target',()=>{
  const result=publicUpdateStatus({phase:'error',step:'backup',targetCommit:approved.commit,errorCode:'backup',logTail:'SECRET=hidden',error:'password'});
  assert.equal(result.phase,'error');
  assert.ok(!JSON.stringify(result).includes('SECRET=hidden'));
  assert.ok(!JSON.stringify(result).includes('password'));
  assert.equal(publicUpdateStatus({phase:'done',step:'health',targetCommit:approved.commit,newCommit:approved.commit}).phase,'error');
  assert.equal(publicUpdateStatus({phase:'done',step:'complete',targetCommit:approved.commit,newCommit:approved.commit}).phase,'done');
});
test('admin and terminal use one supervisor; no unsafe reset or raw logs',()=>{
  const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
  const route=read('../src/app/api/admin/system/changelog/route.ts');
  const worker=read('../../frontend/vps-install/safe-update/worker.sh');
  const terminal=read('../../frontend/vps-install/updater.sh');
  const panel=read('../../frontend/src/components/admin/ServerUpdatePanel.tsx');
  const page=read('../../frontend/src/app/admin/system/page.tsx');
  for(const x of ['prisma.adminUser.findUnique({where:{id:auth.userId},select:{role:true,isActive:true}})','matchesApproval(update.approval,body.targetCommit,body.archiveSha256)','execFileSync','readServerUpdateStatus()'])assert.ok(route.includes(x),x);
  for(const x of ['git reset --hard','origin/master','--accept-data-loss','logTail'])assert.ok(!route.includes(x)&&!worker.includes(x)&&!terminal.includes(x),x);
  assert.ok(worker.indexOf('step backup')<worker.indexOf('step switch'));
  assert.ok(worker.indexOf('health "$TARGET"')<worker.indexOf('status done complete'));
  assert.ok(worker.includes('diff --quiet "$LOCAL" "$TARGET" -- backend/prisma'));
  assert.ok(worker.includes('db-backup-verify.sh'));
  assert.ok(worker.includes('as_app bash "$LIB/check-origin.sh" "$APP"'));
  assert.ok(worker.indexOf('as_app bash "$LIB/check-origin.sh" "$APP"') < worker.indexOf('step verify'));
  assert.ok(worker.includes('swap.journal'));
  assert.ok(worker.includes('flock -n 8'));
  assert.ok(panel.includes('targetCommit:confirmed.commit,archiveSha256:confirmed.archiveSha256'));
  assert.ok(terminal.includes('/usr/local/sbin/hadramout-update-request'));
  assert.ok(!page.includes('plink -ssh'));
});


test('legacy installer settings are preserved privately and checked again before switch',()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const worker=read('../../frontend/vps-install/safe-update/worker.sh');
 const helper=read('../../frontend/vps-install/safe-update/copy-install-config.sh');
 const bootstrap=read('../../frontend/vps-install/safe-update/bootstrap.sh');
 for(const action of ['prepare','verify','finalize']) assert.ok(worker.includes('copy-install-config.sh" '+action+' "$APP" "$STAGE"'));
 assert.ok(worker.indexOf('copy-install-config.sh" verify')<worker.indexOf('step switch'));
 assert.ok(worker.includes('var/www/salfanet-radius/INSTALLATION_INFO.txt'));
 assert.ok(bootstrap.includes('copy-install-config.sh'));
 assert.ok(helper.includes('chmod 600 "$tmp"'));
 assert.ok(helper.includes('cmp -s "$app/$file" "$stage/$file"'));
});


test('update panel blocks stale, unknown, running and already installed targets',()=>{
  const ready={fresh:true,phase:'idle',checking:false,pending:false,ready:true,hasUpdate:true,target:approved.commit,installed:local};
  assert.equal(canConfirmUpdate(ready),true);
  for(const change of [{fresh:false},{phase:'running'},{checking:true},{pending:true},{ready:false},{hasUpdate:false},{target:'bad'},{installed:approved.commit}])assert.equal(canConfirmUpdate({...ready,...change}),false);
  assert.equal(validUpdatePanelStatus({phase:'idle'}),true);
  assert.equal(validUpdatePanelStatus({phase:'running',targetCommit:approved.commit}),true);
  assert.equal(validUpdatePanelStatus({phase:'done',targetCommit:approved.commit,newCommit:approved.commit,step:'complete'}),true);
  for(const bad of [null,{}, {phase:'running'}, {phase:'done',targetCommit:approved.commit,newCommit:local,step:'complete'}, {phase:'done',targetCommit:approved.commit,newCommit:approved.commit,step:'health'}])assert.equal(validUpdatePanelStatus(bad),false);
});
test('worker accepts only unstaged permission drift and panel invalidates old polls',()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const worker=read('../../frontend/vps-install/safe-update/worker.sh');
 const guard=read('../../frontend/vps-install/safe-update/check-install-tree.sh');
 const panel=read('../../frontend/src/components/admin/ServerUpdatePanel.tsx');
 assert.equal(worker.split('check-install-tree.sh" "$APP"').length-1,2);
 assert.ok(guard.includes('diff --cached --quiet --no-ext-diff HEAD --'));
 assert.ok(guard.includes('-c core.fileMode=false diff --quiet --no-ext-diff HEAD --'));
 for(const term of ['request!==generation.current','++generation.current','setFresh(false)','setStatusError(\'\')','setOffer(null)','res.status.targetCommit!==confirmed.commit','canConfirmUpdate({fresh','disabled={busy||!allowed}'])assert.ok(panel.includes(term),term);
});


test('boot recovery retains the journal until post-PM2 health and original commit are verified',()=>{
  const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
  const worker=read('../../frontend/vps-install/safe-update/worker.sh');
  const helper=read('../../frontend/vps-install/safe-update/verify-recovery.sh');
  const boot=read('../../frontend/vps-install/safe-update/bootstrap.sh');
  const unit=read('../../frontend/vps-install/safe-update/hadramout-update-verify@.service');
  assert.ok(worker.includes('source "$LIB/verify-recovery.sh"'));
  assert.ok(worker.includes('if [ "$boot" = verify-boot ]; then'));
  assert.ok(worker.includes('if [ "$boot" = boot ]; then'));
  assert.ok(worker.includes('! verify_restored_head'));
  assert.ok(helper.includes('[ "$actual" = "$LOCAL" ]'));
  assert.ok(helper.indexOf('! health "$LOCAL" || ! pm save')<helper.indexOf('rm -f -- "$PRIVATE/swap.journal"'));
  assert.ok(boot.includes('Wants=hadramout-update-verify@%s.service'));
  assert.ok(unit.includes('After=hadramout-update-recover.service pm2-%i.service mariadb.service freeradius.service'));
  assert.ok(unit.includes('--recover verify-boot'));
});


test('server success and recovered release require actual standard Nginx loopback proxy checks',()=>{
  const read=p=>readFileSync(new URL(p, import.meta.url),'utf8');
  const worker=read('../../frontend/vps-install/safe-update/worker.sh');
  const boot=read('../../frontend/vps-install/safe-update/bootstrap.sh');
  const unit=read('../../frontend/vps-install/safe-update/hadramout-update-verify@.service');
  const proxy=read('../../frontend/vps-install/safe-update/http-health.sh');
  for(const check of ['systemctl is-active --quiet nginx','nginx -t','verify_proxy_health "$expected" http://127.0.0.1']) assert.ok(worker.includes(check),check);
  for(const check of ['/admin/login','/api/health','v.commit!==e','v.dbReady!==true']) assert.ok(proxy.includes(check),check);
  assert.ok(boot.includes('http-health.sh'));
  assert.ok(worker.includes('source "$LIB/http-health.sh"'));
  assert.match(boot,/freeradius nginx flock/);
  assert.match(unit,/After=.*nginx\.service/);
  assert.ok(worker.indexOf('health "$TARGET"')<worker.indexOf('status done complete'));
});


test('whole-cgroup failure has a separate recovery unit serialized with requests',()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const unit=read('../../frontend/vps-install/safe-update/hadramout-update.service');
 const independent=read('../../frontend/vps-install/safe-update/hadramout-update-failure-recover.service');
 const helper=read('../../frontend/vps-install/safe-update/failure-recover.sh');
 const boot=read('../../frontend/vps-install/safe-update/bootstrap.sh');
 assert.ok(unit.includes('OnFailure=hadramout-update-failure-recover.service'));
 assert.ok(unit.includes('ExecStopPost='));
 assert.ok(independent.includes('After=hadramout-update.service'));
 assert.ok(independent.includes('failure-recover.sh'));
 for(const token of ['request.lock','flock -w 20 9','ActiveState',' = failed ]','list-jobs','swap.journal','worker.sh --recover']) assert.ok(helper.includes(token),token);
 const installed=boot.match(/^for f in ([^;\n]+); do$/m);
 assert.ok(installed,'bootstrap helper installation loop');
 assert.ok(installed[1].trim().split(/\s+/).includes('failure-recover.sh'));
 assert.ok(boot.includes('/etc/systemd/system/hadramout-update-failure-recover.service'));
});


test('update authorization rechecks active account and current role before reads or requests',()=>{
 const route=readFileSync(new URL('../src/app/api/admin/system/changelog/route.ts',import.meta.url),'utf8');
 assert.ok(route.includes("auth.session.user.role!=='SUPER_ADMIN'"));
 assert.ok(route.includes("current?.role!=='SUPER_ADMIN'||current.isActive!==true"));
 assert.equal(route.split('const denied=await authorize();if(denied)return denied;').length-1,2);
 assert.ok(route.indexOf('const denied=await authorize();if(denied)return denied;',route.indexOf('export async function POST'))<route.indexOf('execFileSync(REQUEST_COMMAND,args'));
});


test('current-host release qualification must match installed Node version and isolate source failure stages',()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const setup=read('../../frontend/vps-install/safe-update/debian-vm-service-guest.sh');
 const report=read('../../frontend/scripts/verify-release-candidate-evidence.mjs');
 const server=read('../src/server/server-update.ts');
 const diagnostic=read('../../frontend/vps-install/safe-update/host-readiness.sh');
 assert.ok(setup.includes('version=v22.24.0'));
 assert.ok(report.includes("assert.equal(v.nodeVersion,'v22.24.0')"));
 for(const stage of ['local','origin','fetch','main','approval','history'])assert.ok(server.includes(stage));
 assert.ok(server.includes('return unavailable(reasons[failureStage])'));
 assert.ok(diagnostic.includes('APP_NODE_VERSION')&&diagnostic.includes('APP_PNPM_VERSION'));
});


test('UP20 refuses unknown installation and keeps historical completion separate',()=>{
 const local='a'.repeat(40),target='b'.repeat(40),older='c'.repeat(40),digest='d'.repeat(64);
 const done={phase:'done',step:'complete',targetCommit:older,newCommit:older};
 assert.equal(installedUpdateCommit(local,done),local);
 assert.equal(installedUpdateCommit(undefined,done),older);
 const offer={ready:true,hasUpdate:true,localCommit:local,remoteCommit:target,mainCommit:target,approval:{commit:target,archiveSha256:digest},commits:[]};
 assert.equal(validUpdateOffer(offer),true);
 assert.equal(validUpdateOffer({...offer,localCommit:'unknown'}),false);
 assert.equal(validUpdateOffer({...offer,mainCommit:'unknown'}),false);
 const input={fresh:true,phase:'idle',checking:false,pending:false,ready:true,hasUpdate:true,target,installed:local};
 assert.equal(canConfirmUpdate(input),true);
 assert.equal(canConfirmUpdate({...input,installed:'unknown'}),false);
 assert.equal(canConfirmUpdate({...input,installed:undefined}),false);
 assert.equal(validUpdatePanelStatus({...done,startedAt:-1}),false);
 assert.equal(validUpdatePanelStatus({phase:'idle',targetCommit:target}),false);
});

test('Hadramout APK migration preserves strict role and ABI selection for both naming conventions', () => {
  for (const target of ['admin','customer','collector','agent','technician']) {
    for (const prefix of ['hadramout','salfanet']) {
      const file = {name:`${prefix}-${target}-arm64-v8a.apk`,versionCode:42,size:110};
      const manifest = {files:{'arm64-v8a':file}};
      assert.deepEqual(selectApkAsset(manifest,target), file);
      assert.equal(selectApkAsset(manifest,target,'x86_64'), null);
      assert.equal(selectApkAsset(manifest,target === 'agent' ? 'admin' : 'agent'), null);
    }
  }
});
