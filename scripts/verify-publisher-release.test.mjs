import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {SERVER_REPOSITORY,SERVER_ORIGIN,releaseMessage} from '../backend/src/server/server-update-policy.ts';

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
