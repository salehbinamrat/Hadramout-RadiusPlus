import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {generateKeyPairSync,sign,createHash,randomBytes} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,readFileSync,copyFileSync,readdirSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {SERVER_REPOSITORY,SERVER_ORIGIN,releaseMessage,verifySignedRelease} from '../backend/src/server/server-update-policy.ts';

test('publisher check validates an offline archive and rejects inconsistent releases without changing Git',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'publisher-test-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const env={PATH:process.env.PATH,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',LANG:'C'};
  const git=(...args)=>execFileSync('git',['-c','user.name=Lab','-c','user.email=lab@example.invalid',...args],{cwd,env});
  const ref=name=>git('rev-parse',name).toString().trim();
  const write=(file,data)=>writeFileSync(join(cwd,file),data);
  git('init','-q','-b','main');
  git('remote','add','origin',SERVER_ORIGIN);
  function commit(version) {
    for (const dir of ['','frontend/','backend/','packages/shared-types/']) {
      mkdirSync(join(cwd,dir),{recursive:true});
      write(dir+'package.json',JSON.stringify({version}));
    }
    write('VERSION',version);
    git('add','VERSION','package.json','backend','frontend','packages');
    git('commit','-qm',version);
    git('update-ref','refs/remotes/origin/main',ref('HEAD'));
    return ref('HEAD');
  }
  const base=commit('1.0.0');
  const target=commit('1.0.1');
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  write('key.pem',publicKey.export({type:'spki',format:'pem'}));
  const cli=fileURLToPath(new URL('./verify-publisher-release.mjs',import.meta.url));
  function probe(change={},tamper=false) {
    const tar=git('archive','--format=tar','HEAD');
    const release={repository:SERVER_REPOSITORY,branch:'main',commit:ref('HEAD'),tree:ref('HEAD^{tree}'),
      archiveSize:tar.length,archiveSha256:createHash('sha256').update(tar).digest('hex'),
      fromVersion:'1.0.0',version:'1.0.1',platform:process.platform+'-'+process.arch,
      labAccepted:true,schemaPolicy:'unchanged',keyId:'test',notes:'fixture',
      expiresAt:new Date(Date.now()+600000).toISOString(),...change};
    const signature=sign(null,releaseMessage(release),privateKey).toString('base64');
    if(tamper)release.notes='altered';
    write('manifest.json',JSON.stringify({...release,signature}));
    return spawnSync(process.execPath,['--experimental-strip-types',cli,base,'key.pem','manifest.json'],{env,cwd,encoding:'utf8'});
  }
  const ok=probe();
  assert.equal(ok.status,0,ok.stderr);
  assert.ok(ok.stdout.includes(target));
  assert.match(probe({},true).stderr,/التوقيع/);
  assert.match(probe({archiveSha256:'0'.repeat(64)}).stderr,/أرشيف/);
  assert.match(probe({fromVersion:'0.1.0'}).stderr,/أرقام/);
  assert.equal(ref('HEAD'),target);
  mkdirSync(join(cwd,'backend/prisma'));
  write('backend/prisma/schema.prisma','fixture');
  const other=commit('1.0.2');
  assert.match(probe({version:'1.0.2'}).stderr,/المحمية/);
  assert.equal(ref('HEAD'),other);
  assert.equal(git('tag','--list').length,0);
});

test('offline publisher signs only the accepted upgrade and exports a single verifiable manifest',
  {skip:process.platform!=='linux'},t=>{
  const dir=mkdtempSync(join(tmpdir(),'publisher-cli-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const env={PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',LANG:'C.UTF-8'};
  const cwd=join(dir,'source'),keys=join(dir,'keys'),out=join(dir,'release'),notes=join(dir,'notes.txt');
  const project=fileURLToPath(new URL('..',import.meta.url));
  mkdirSync(cwd);
  mkdirSync(keys,{mode:0o700});
  const git=(...args)=>execFileSync('git',['-c','user.name=Lab','-c','user.email=lab@example.invalid',...args],{cwd,env,encoding:'utf8'}).trim();
  git('init','-qb','main');
  git('remote','add','origin',SERVER_ORIGIN);
  for(const path of ['scripts/radiusplus-publisher.sh','scripts/prepare-publisher-release.mjs',
    'scripts/publisher-repository.mjs','scripts/verify-publisher-release.mjs',
    'frontend/vps-install/radiusplus-authorization.sh','backend/src/server/update-readiness.ts',
    'backend/src/server/server-update-policy.ts','backend/src/server/update-source.ts']){
    mkdirSync(dirname(join(cwd,path)),{recursive:true});
    copyFileSync(join(project,path),join(cwd,path));
  }
  function commit(version,mobile=version){
    const write=(path,text)=>{
      mkdirSync(dirname(join(cwd,path)),{recursive:true});
      writeFileSync(join(cwd,path),text);
    };
    write('VERSION',version);
    for(const prefix of ['','backend/','frontend/','packages/shared-types/']){
      write(prefix+'package.json',JSON.stringify({version}));
    }
    for(const app of ['admin','customer','technician','collector','agent']){
      write('mobile/'+app+'_app/pubspec.yaml','version: '+mobile+'+1\n');
    }
    git('add','.');
    git('commit','-qm',version);
    git('update-ref','refs/remotes/origin/main','HEAD');
    return git('rev-parse','HEAD');
  }
  const base=commit('1.0.0'),target=commit('1.0.1');
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const pem=publicKey.export({type:'spki',format:'pem'});
  const passphrase=randomBytes(32).toString('hex');
  writeFileSync(join(keys,'publisher.pem'),pem);
  writeFileSync(join(keys,'publisher-private.pem'),privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase}),{mode:0o600});
  writeFileSync(notes,'تحسين وظائف التحديث');
  // Detached OpenSSL reads a disposable fixture passphrase on stdin, never from the developer's terminal.
  function run(sha,flag='--lab-accepted',from=base,dest=out){
    // Invalid CLI flags exit before reading stdin. A racing pipe write can mask the rejection with EPIPE.
    const input=flag==='--lab-accepted'?passphrase+'\n':undefined;
    const r=spawnSync('bash',['scripts/radiusplus-publisher.sh','release',keys,from,flag,sha,notes,dest],
      {cwd,env,encoding:'utf8',input,timeout:15000,detached:true});
    assert.equal(r.signal,null);
    assert.equal(r.error,undefined);
    assert.ok(!(r.stdout+r.stderr).includes(passphrase));
    return r.status;
  }
  assert.notEqual(run(target,'--unchecked'),0);
  assert.notEqual(run(base),0);
  assert.notEqual(run(target,'--lab-accepted',target),0);
  writeFileSync(join(cwd,'extra'),'unreviewed');
  assert.notEqual(run(target),0);
  rmSync(join(cwd,'extra'));
  assert.equal(existsSync(out),false);
  assert.equal(run(target),0);
  assert.deepEqual(readdirSync(out),['hadramout-server-update.json']);
  const data=JSON.parse(readFileSync(join(out,'hadramout-server-update.json'),'utf8'));
  assert.equal(verifySignedRelease(data,pem)?.commit,target);
  assert.equal(data.fromVersion,'1.0.0');
  assert.equal(data.version,'1.0.1');
  assert.equal(data.notes,'تحسين وظائف التحديث');
  assert.equal(data.keyId,createHash('sha256').update(pem).digest('hex').slice(0,24));
  const publishCli=join(project,'scripts/publish-approved-release.mjs');
  const probe=(sha,manifest)=>spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',
    'const {verifyInput}=await import(process.argv[2]);await verifyInput(...process.argv.slice(3))',
    'verification-test',publishCli,base,sha,join(keys,'publisher.pem'),manifest],{cwd,env,encoding:'utf8'});
  const signed=join(out,'hadramout-server-update.json');
  const checked=probe(target,signed);
  assert.equal(checked.status,0,checked.stderr);
  assert.notEqual(probe(base,signed).status,0);
  const altered=join(dir,'altered.json');
  writeFileSync(altered,JSON.stringify({...data,notes:'changed'}));
  assert.notEqual(probe(target,altered).status,0);
  assert.notEqual(run(target),0);
  const other=join(dir,'other');
  const rejected=sha=>assert.notEqual(run(sha,'--lab-accepted',base,other),0);
  const publicFile=join(keys,'publisher.pem');
  writeFileSync(publicFile,generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}));
  rejected(target);
  writeFileSync(publicFile,pem);
  rejected(commit('1.0.2','1.0.1'));
  rejected(commit('0.9.0'));
  mkdirSync(join(cwd,'backend/prisma'));
  writeFileSync(join(cwd,'backend/prisma/schema.prisma'),'changed');
  rejected(commit('1.0.3'));
  assert.equal(existsSync(other),false);
  assert.equal(git('tag','--list'),'');
  assert.equal(git('status','--porcelain'),'');
});
