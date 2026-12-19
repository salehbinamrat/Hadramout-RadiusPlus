import { test } from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const project=fileURLToPath(new URL('..',import.meta.url));
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'radiusplus-permit-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cwd=join(dir,'repo'),bundle=join(dir,'transfer');
  mkdirSync(cwd);mkdirSync(bundle);
  const env={PATH:process.env.PATH,LANG:'C.UTF-8',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'};
  const git=(...args)=>execFileSync('git',args,{cwd,env});
  git('init','-qb','main');
  const repo='salehbinamrat/Hadramout-RadiusPlus';
  git('remote','add','origin','https://github.com/'+repo+'.git');
  function commit(version) {
    writeFileSync(join(cwd,'VERSION'),version);
    git('add','VERSION');
    git('-c','user.name=Lab','-c','user.email=fixture@example.invalid','commit','-qm',version);
    git('update-ref','refs/remotes/origin/main','HEAD');
    return git('rev-parse','HEAD').toString().trim();
  }
  const sha=commit('1.0.0');
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const pem=publicKey.export({type:'spki',format:'pem'});
  const pin=createHash('sha256').update(pem).digest('hex');
  const now=Math.floor(Date.now()/1000);
  const file=name=>join(bundle,name);
  function authorize(expiry=now+3600,domain='hadramout-initial-supervisor/v1') {
    const tree=git('rev-parse',sha+'^{tree}').toString().trim();
    const archive=createHash('sha256').update(git('archive','--format=tar',sha)).digest('hex');
    const data=[domain,repo,'main',sha,tree,archive,pin,expiry,''].join('\n');
    writeFileSync(file('publisher.pem'),pem);
    writeFileSync(file('expires'),expiry+'\n');
    writeFileSync(file('install.sig'),sign(null,Buffer.from(data),privateKey));
  }
  function verify(expected=pin,head=sha) {
    const result=spawnSync('bash',['-euo','pipefail','-c',
      'source "$1/frontend/vps-install/radiusplus-authorization.sh"; rp_verify_authorization "$2" "$3" "$PWD" "$4"',
      'test',project,bundle,expected,head],{cwd,env,encoding:'utf8',timeout:10000});
    assert.equal(result.signal,null);
    return result.status;
  }
  authorize();
  return {dir,cwd,verify,file,authorize,commit,git,pin,now};
}

test('an offline install permit is pinned to a complete checkout, separate from a release',t=>{
  const {verify,cwd,authorize,commit,git,now,pin}=fixture(t);
  assert.equal(verify(),0);
  assert.notEqual(verify('f'.repeat(64)),0);
  authorize(now-1);assert.notEqual(verify(),0);
  authorize(now+8*86400);assert.notEqual(verify(),0);
  authorize(now+60,'hadramout-server-update/v2');assert.notEqual(verify(),0);
  authorize();
  writeFileSync(join(cwd,'VERSION'),'edited');
  assert.notEqual(verify(),0);
  git('restore','VERSION');
  git('remote','set-url','origin','https://example.invalid/other.git');
  assert.notEqual(verify(),0);
  git('remote','set-url','origin','https://github.com/salehbinamrat/Hadramout-RadiusPlus.git');
  const second=commit('1.0.1');
  assert.notEqual(verify(pin,second),0);
  assert.notEqual(verify(),0);
  assert.equal(git('tag','-l').length,0);
});

test('transfer accepts only three public files, rejects tampering, links and an extra file',t=>{
  const {file,dir,verify,authorize}=fixture(t);
  assert.equal(verify(),0);
  writeFileSync(file('extra'),'unrelated');
  assert.notEqual(verify(),0);
  rmSync(file('extra'));
  const sig=readFileSync(file('install.sig'));
  sig[3]^=1;writeFileSync(file('install.sig'),sig);
  assert.notEqual(verify(),0);
  authorize();
  writeFileSync(join(dir,'key-copy'),readFileSync(file('publisher.pem')));
  rmSync(file('publisher.pem'));
  symlinkSync(join(dir,'key-copy'),file('publisher.pem'));
  assert.notEqual(verify(),0);
});

test('operator key initialization never overwrites an existing directory or writes into the checkout',t=>{
  const {dir}=fixture(t);
  const script=join(project,'scripts/radiusplus-publisher.sh');
  for(const dest of [dir,join(project,'forbidden-key-directory')]){
    const result=spawnSync('bash',[script,'init',dest],{stdio:'ignore',timeout:3000});
    assert.notEqual(result.status,0);
  }
});
