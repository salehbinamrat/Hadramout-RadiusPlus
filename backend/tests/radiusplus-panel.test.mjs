import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { discoveryGitEnv, routineUpgrade, updateReadiness, protectedPaths, supervisorFiles } from '../src/server/update-readiness.ts';
import { verifyApprovedHistory, SERVER_ORIGIN } from '../src/server/server-update-policy.ts';
import { validUpdateOffer } from '../../frontend/src/lib/server-update-panel-status.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = p => readFileSync(join(root, 'frontend/vps-install', p), 'utf8');
function repository(t) {
  const dir = mkdtempSync(join(tmpdir(),'radiusplus-setup-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const git = args => execFileSync('git', ['-C',dir,...args], { encoding:'utf8' }).trim();
  git(['init','--quiet','--initial-branch=main']);
  git(['remote','add','origin',SERVER_ORIGIN]);
  function commit(path, content) {
    mkdirSync(dirname(join(dir,path)), { recursive:true });
    writeFileSync(join(dir,path),content);
    git(['add','--',path]);
    git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false',
      'commit','-qm','test change']);
    return git(['rev-parse','HEAD']);
  }
  return { dir, git, commit };
}

test('two successive Git upgrades require linear ancestry and unchanged protected files', t => {
  const { git, commit } = repository(t);
  const a = commit('VERSION','1.0.0'), b = commit('VERSION','1.0.1'), c = commit('VERSION','1.0.2');
  for (const [local,target] of [[a,b],[b,c]]) {
    const approval = { commit:target, tree:git(['rev-parse',target+'^{tree}']) };
    assert.ok(verifyApprovedHistory(git,local,c,approval));
    assert.ok(routineUpgrade(git,local,target));
    assert.equal(verifyApprovedHistory(git,target,c,{ commit:local, tree:git(['rev-parse',local+'^{tree}']) }),false);
  }
  const worker = read('safe-update/worker.sh').split('\n').find(line => line.includes('diff --quiet "$LOCAL" "$TARGET" --'));
  assert.deepEqual(worker.split(' -- ')[1].split(' '), protectedPaths);
  let last = c;
  for (const path of protectedPaths) {
    const next = commit(path.includes('.') ? path : path+'/example', 'changed');
    assert.equal(routineUpgrade(git,last,next),false,path);
    last = next;
  }
});

test('offer readiness requires matching build, publisher, origin and all supervisor files', () => {
  const sha = 'a'.repeat(40);
  const check = (run = sha, source = true, missing = '', trusted = true, verifiedBoot = true) =>
    updateReadiness(sha,source,run,p => p !== missing,() => trusted,() => verifiedBoot);
  assert.ok(check().ready);
  assert.equal(check('unknown').ready,false);
  assert.equal(check(sha,false).ready,false);
  assert.equal(check(sha,true,'',false).ready,false);
  const pendingBoot = check(sha,true,'',true,false);
  assert.equal(pendingBoot.ready,false);
  assert.equal(pendingBoot.checks.supervisor,true);
  assert.equal(pendingBoot.checks.recovery,false);
  for (const file of supervisorFiles) {
    assert.equal(check(sha,true,file).ready,false);
    assert.ok(read('safe-update/bootstrap.sh').includes(file.split('/').pop()),file);
  }
  const offer = { ...check('different'), localCommit:sha, mainCommit:sha, remoteCommit:'unknown',
    approval:null, hasUpdate:false, commits:[] };
  assert.ok(validUpdateOffer(offer));
  assert.ok(validUpdateOffer({...offer,...pendingBoot}));
  assert.equal(validUpdateOffer({...offer,...pendingBoot,ready:true}),false);
  assert.equal(validUpdateOffer({...offer,...pendingBoot,checks:{...pendingBoot.checks,recovery:'yes'}}),false);
  assert.equal(validUpdateOffer({ ...offer, ready:true }),false);
  assert.equal(validUpdateOffer({ ...offer, checks:{source:'yes'} }),false);
});

function shell(script, env = {}) {
  return spawnSync('bash', ['-c',script], { cwd:root, encoding:'utf8', timeout:15000,
    env:{ PATH:process.env.PATH, LANG:'C.UTF-8', INSTALL_LOG:'/dev/null', INSTALL_LOG_INITIALIZED:'true', ...env } });
}

test('pristine main checkout required before installation, including explicit remote and ignored files', t => {
  const { dir, git, commit } = repository(t);
  const head = commit('.gitignore','.env\n');
  const sourceCheck = (remote = head) => shell(`
    source frontend/vps-install/install-radiusplus-debian.sh
    git() {
      if [ "$7" = ls-remote ]; then
        [ "$9" = "$EXPECTED_ORIGIN" ] || return 1
        printf '%s\\trefs/heads/main\\n' "$REMOTE"
      else command git "$@"; fi
    }
    radiusplus_source_check "$REPO"
  `, { REMOTE:remote, REPO:dir, EXPECTED_ORIGIN:SERVER_ORIGIN });
  assert.equal(sourceCheck().stdout.trim(),head);
  assert.notEqual(sourceCheck('b'.repeat(40)).status,0);
  writeFileSync(join(dir,'.env'),'');
  assert.notEqual(sourceCheck().status,0);
  rmSync(join(dir,'.env'));
  git(['remote','set-url','origin',SERVER_ORIGIN+'-other']);
  assert.notEqual(sourceCheck().status,0);
  git(['remote','set-url','origin',SERVER_ORIGIN]);
  git(['switch','-qc','other']);
  assert.notEqual(sourceCheck().status,0);
  git(['switch','-q','main']);
  writeFileSync(join(dir,'.gitignore'),'modified');
  assert.notEqual(sourceCheck().status,0);
  assert.notEqual(shell('source frontend/vps-install/install-radiusplus-debian.sh; radiusplus_checkout "$REPO" "$SHA"',
    { REPO:dir, SHA:head }).status,0);
  assert.equal(readFileSync(join(dir,'.gitignore'),'utf8'),'modified');
});

test('PM2 setup propagates failed builds, skips legacy launcher on a new panel install', () => {
  const setup = `
    source frontend/vps-install/install-pm2.sh
    install_pm2() { :; }
    check_and_create_swap() { :; }
    create_pm2_config() { :; }
    build_application() { return "$BUILD"; }
    start_pm2_app() { echo started; return "$START"; }
    start_cron_service() { :; }
    run_post_install_fixes() { :; }
    create_deployment_script() { echo legacy; }
    sudo() { :; }
    install_pm2_and_build
  `;
  function install(build, start, sha='a'.repeat(40)) {
    return shell(setup,{BUILD:build, START:start, RADIUSPLUS_PANEL_SHA:sha});
  }
  assert.equal(install(1,0).status,1);
  assert.doesNotMatch(install(1,0).stdout,/started/);
  assert.equal(install(0,1).status,1);
  assert.equal(install(0,0).status,0);
  assert.doesNotMatch(install(0,0).stdout,/legacy/);
  assert.match(install(0,0,'').stdout,/legacy/);
});

test('installation checks both running commits, database and all four PM2 processes', t => {
  const { dir, commit } = repository(t);
  const sha = commit('frontend/vps-install/safe-update/check-origin.sh',read('safe-update/check-origin.sh'));
  const script = `
    set -o pipefail
    source frontend/vps-install/install-radiusplus-debian.sh
    stat() { echo salfanet; }
    systemctl() { return 0; }
    sudo() {
      shift 2
      if [ "$1" = pm2 ]; then
        node -e 'process.stdout.write(JSON.stringify(["frontend","backend","cron","wa"].map(s=>({
          name:"salfanet-"+s,pm2_env:{status:s===process.env.FAILED?"offline":"online"}
        }))))'
      else "$@"; fi
    }
    curl() {
      if [[ "$*" == *3000/* ]]; then echo "$FRONT"; else echo "$BACK"; fi
    }
    radiusplus_check_runtime "$APP" "$HEAD" salfanet 2>/dev/null
  `;
  const fake = { HEAD:sha, APP:dir, FRONT:JSON.stringify({commit:sha}),
    BACK:JSON.stringify({commit:sha,dbReady:true,status:'ok'}) };
  assert.equal(shell(script,fake).status,0);
  for (const mismatch of [{ FRONT:'{}' }, { BACK:JSON.stringify({commit:sha,status:'ok',dbReady:false}) },
    { BACK:JSON.stringify({commit:'old',status:'ok',dbReady:true}) }, { FAILED:'wa' }]) {
    assert.notEqual(shell(script,{ ...fake,...mismatch }).status,0);
  }
  writeFileSync(join(dir,'deploy.sh'),'unexpected local file');
  assert.notEqual(shell(script,fake).status,0);
});

test('Git discovery retains the service HTTPS proxy while keeping the protocol and origin policy', () => {
  const url = 'http://proxy.example.invalid';
  const env = discoveryGitEnv({HTTPS_PROXY:url, NO_PROXY:'localhost', GIT_CONFIG_GLOBAL:'user-config',
    GIT_ALLOW_PROTOCOL:'file', OTHER_VARIABLE:'ignored'});
  assert.equal(env.https_proxy,url);
  assert.equal(env.no_proxy,'localhost');
  assert.equal(env.GIT_ALLOW_PROTOCOL,'https');
  assert.equal(env.GIT_CONFIG_GLOBAL,'/dev/null');
  assert.equal(env.OTHER_VARIABLE,undefined);
  assert.equal(discoveryGitEnv({}).https_proxy,undefined);
});
