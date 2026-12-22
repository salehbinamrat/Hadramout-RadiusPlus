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

const processList = ['frontend', 'backend', 'cron', 'wa'];
function pm2Fixture(app, failed) {
  const saved = processList.map(part => ({ name:'salfanet-' + part, pm_cwd:app, status:part === failed ? 'offline' : 'online' }));
  return {
    LIVE:JSON.stringify(saved.map(row=>({ name:row.name, pm2_env:row }))),
    DUMP:JSON.stringify(saved),
  };
}

const pm2Stubs = `
  systemctl(){
    case "$1" in
      list-unit-files) echo "$UNITS"; [ "$FAULT" != units ] ;;
      cat) [ "$FAULT" != unit ] ;;
      is-enabled) echo "$BOOT"; [ "$FAULT" != enable ] ;;
      show) echo "$UNIT_USER" ;;
      *) return 1 ;;
    esac
  }
  pm2_stub(){
    case "$*" in
      *"pm2 start ecosystem.config.js"*) [ "$FAULT" != start ] ;;
      *"pm2 save"*) [ "$FAULT" != save ] ;;
      *"pm2 startup systemd"*)
        if [ -n "$TRACE" ]; then echo registered >>"$TRACE"; fi
        [ "$FAULT" != startup ] ;;
      *"pm2 jlist"*) echo "$LIVE"; [ "$FAULT" != list ] ;;
      *"dump.pm2"*) echo "$DUMP"; [ "$FAULT" != dump ] ;;
      *) return 1 ;;
    esac
  }
`;

test('RP-01 installer does not report PM2 success on an incomplete process set or a failed boot setup', t => {
  const dir = mkdtempSync(join(tmpdir(),'radiusplus-pm2-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for (const part of ['frontend','backend']) {
    const path=join(dir,part,'.next','standalone',part);
    mkdirSync(path,{recursive:true}); writeFileSync(join(path,'server.js'),'');
  }
  for (const file of ['wa-service.js','cron-runner.ts']) writeFileSync(join(dir,'backend',file),'');
  const setup = `
    set -eo pipefail
    source frontend/vps-install/install-pm2.sh
    chown(){ :; }
    chmod(){ :; }
    mkdir(){ :; }
    sleep(){ :; }
    tee(){ cat >/dev/null; }
    getent(){ echo "salfanet:x:1001:1001::$APP_DIR:/bin/bash"; }
    ss(){
      if [[ "$FAULT" == inspect ]]; then return 1; fi
      if [[ -n "$BUSY" && "$*" == *":$BUSY" ]]; then echo 'private-listener-details'; fi
    }
    ${pm2Stubs}
    sudo(){ pm2_stub "$@"; }
    if start_pm2_app; then exit 0; else exit 1; fi
  `;
  const healthy={APP_USER:'salfanet',APP_GROUP:'salfanet',APP_DIR:dir,BOOT:'enabled',UNIT_USER:'salfanet',...pm2Fixture(dir)};
  const live=JSON.parse(healthy.LIVE), saved=JSON.parse(healthy.DUMP);
  const failures = [
    ...['start','save','startup','unit','enable','list','dump'].map(FAULT=>[FAULT,{FAULT}]),
    ['unavailable inspector',{FAULT:'inspect'}], ['unavailable systemd',{FAULT:'units'}],
    ...['3000','3001','4000'].map(BUSY=>['occupied port '+BUSY,{BUSY}]),
    ['existing service',{UNITS:'pm2-salfanet.service enabled enabled'}],
    ['disabled',{BOOT:'disabled'}], ['runtime-only',{BOOT:'enabled-runtime'}],
    ['wrong unit user',{UNIT_USER:'root'}],
    ['one process',{LIVE:JSON.stringify(live.slice(0,1))}],
    ['duplicate',{LIVE:JSON.stringify([...live,live[0]])}],
    ['offline',{LIVE:healthy.LIVE.replace('online','stopped')}],
    ['foreign directory',pm2Fixture('/tmp/other')],
    ['missing worker',{DUMP:JSON.stringify(saved.slice(0,3))}],
    ['empty dump',{DUMP:'[]'}], ['malformed',{DUMP:'invalid-private-value'}],
  ];
  const run=env=>shell(setup,{...healthy,...env});
  assert.equal(run({}).status,0);
  const missed=[];
  for (const [name,override] of failures) {
    const result=run(override);
    if (result.status!==1 || /Applications started successfully|invalid-private-value|private-listener-details|اجتازت عمليات PM2/.test(result.stdout+result.stderr)) missed.push(name);
  }
  assert.deepEqual(missed,[]);
  const trace=join(dir,'startup');
  writeFileSync(trace,'');
  assert.equal(run({TRACE:trace,DUMP:'[]'}).status,1);
  assert.equal(readFileSync(trace,'utf8'),'');
  assert.equal(run({TRACE:trace,UNITS:'pm2-other.service enabled enabled'}).status,0);
  assert.equal(readFileSync(trace,'utf8'),'registered\n');
  mkdirSync(join(dir,'.pm2'));
  const previous=join(dir,'.pm2','dump.pm2');
  writeFileSync(previous,'previous state');
  assert.equal(run({}).status,1);
  assert.equal(readFileSync(previous,'utf8'),'previous state');
  assert.doesNotMatch(read('install-pm2.sh'),/pm2 (delete|kill)|\bpkill\b|\bkill -9/);
});


test('RP-01 checks existing PM2 state before installing anything globally', t => {
  const dir=mkdtempSync(join(tmpdir(),'radiusplus-pm2-home-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const setup=`
    source frontend/vps-install/install-pm2.sh
    getent(){ echo "salfanet:x:1001:1001::$APP_DIR:/bin/bash"; }
    ss(){ :; }
    systemctl(){ echo "$UNITS"; }
    npm(){ exit 51; }
    pm2(){ exit 52; }
    sudo(){ exit 53; }
    if install_pm2; then exit 54; else exit 1; fi
  `;
  const env={APP_USER:'salfanet',APP_DIR:dir};
  assert.equal(shell(setup,{...env,UNITS:'pm2-salfanet.service disabled disabled'}).status,1);
  mkdirSync(join(dir,'.pm2'));
  for (const file of ['pm2.pid','pub.sock','rpc.sock','dump.pm2','dump.pm2.bak']) {
    const path=join(dir,'.pm2',file);
    writeFileSync(path,'operator');
    assert.equal(shell(setup,env).status,1,file);
    assert.equal(readFileSync(path,'utf8'),'operator');
    rmSync(path);
  }
});

test('installation checks both running commits, database and all four PM2 processes', t => {
  const { dir, commit } = repository(t);
  const sha = commit('frontend/vps-install/safe-update/check-origin.sh',read('safe-update/check-origin.sh'));
  const script = `
    set -o pipefail
    source frontend/vps-install/install-radiusplus-debian.sh
    stat() { echo salfanet; }
    ${pm2Stubs}
    sudo() {
      case "$*" in
        *"pm2 jlist"*|*"dump.pm2"*) pm2_stub "$@" ;;
        *) shift 2; "$@" ;;
      esac
    }
    curl() {
      if [[ "$*" == *3000/* ]]; then echo "$FRONT"; else echo "$BACK"; fi
    }
    radiusplus_check_runtime "$APP" "$HEAD" salfanet 2>/dev/null
  `;
  const fake = { ...pm2Fixture(dir), BOOT:'enabled', UNIT_USER:'salfanet', HEAD:sha, APP:dir, FRONT:JSON.stringify({commit:sha}),
    BACK:JSON.stringify({commit:sha,dbReady:true,status:'ok'}) };
  assert.equal(shell(script,fake).status,0);
  for (const mismatch of [{ FRONT:'{}' }, { BACK:JSON.stringify({commit:sha,status:'ok',dbReady:false}) },
    { BACK:JSON.stringify({commit:'old',status:'ok',dbReady:true}) }, { LIVE:pm2Fixture(dir, 'wa').LIVE }, {DUMP:'[]'}, {BOOT:'disabled'}]) {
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
