import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { HADRAMOUT_REPO, isHadramoutOrigin, apkGithubBase, gitUpdateStatus } from '../src/server/update-source.ts';
import { SERVER_REPOSITORY, parseServerApproval } from '../src/server/server-update-policy.ts';
const old = 'salehbinamrat/Hadramout-RADUIS';
const current = 'salehbinamrat/Hadramout-RadiusPlus';
test('new repo is exclusively trusted; old repo cannot offer server or APK updates', () => {
  assert.equal(HADRAMOUT_REPO, current); assert.equal(SERVER_REPOSITORY, current);
  for (const prefix of ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/']) {
    for (const suffix of ['', '.git']) {
      assert.equal(isHadramoutOrigin(prefix + current + suffix), true);
      assert.equal(isHadramoutOrigin(prefix + old + suffix), false);
    }
  }
  assert.equal(apkGithubBase(old), null);
  assert.equal(apkGithubBase(undefined), 'https://github.com/' + current + '/releases/download/apk-latest');
  const manifest = {repository: current, branch:'main', commit:'a'.repeat(40), tree:'b'.repeat(40), archiveSha256:'c'.repeat(64), schemaPolicy:'unchanged', labAccepted:true};
  assert.deepEqual(parseServerApproval(manifest),manifest);
  assert.equal(parseServerApproval({...manifest, repository:old}),null);
  const previous = 'salehbinamrat/Hadramout-Radius2';
  assert.equal(isHadramoutOrigin('https://github.com/' + previous + '.git'), false);
  assert.equal(apkGithubBase(previous), null);
  assert.equal(parseServerApproval({...manifest, repository:previous}), null);
  const calls=[];
  assert.equal(gitUpdateStatus(args=>{calls.push(args);return 'https://github.com/'+old+'.git';},'a'.repeat(40)).hasUpdate,false);
  assert.equal(calls.length,1);
});
test('real Git origin guard rejects original and multiple fetch origins', () => {
  const dir=mkdtempSync(join(tmpdir(),'radius2-origin-'));
  const script=new URL('../../frontend/vps-install/safe-update/check-origin.sh',import.meta.url).pathname;
  try {
    execFileSync('git',['init','-q',dir]);
    execFileSync('git',['-C',dir,'remote','add','origin','https://github.com/'+old+'.git']);
    assert.equal(spawnSync('bash',[script,dir]).status,1);
    execFileSync('git',['-C',dir,'remote','set-url','origin','https://github.com/'+current+'.git']);
    assert.equal(spawnSync('bash',[script,dir]).status,0);
    execFileSync('git',['-C',dir,'remote','set-url','--add','origin','https://github.com/'+old+'.git']);
    assert.equal(spawnSync('bash',[script,dir]).status,1);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
