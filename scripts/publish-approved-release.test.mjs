import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {MANIFEST_NAME,APPROVAL_TAG,SERVER_REPOSITORY} from '../backend/src/server/server-update-policy.ts';
import {publish} from './publish-approved-release.mjs';
import {nextVersion} from './next-server-version.mjs';

const a='a'.repeat(40), b='b'.repeat(40), c='c'.repeat(40);
const json=commit=>Buffer.from(JSON.stringify({repository:SERVER_REPOSITORY,branch:'main',
  commit,tree:'d'.repeat(40),archiveSha256:'e'.repeat(64),labAccepted:true,schemaPolicy:'unchanged'}));
function fixture() {
  const s={main:b,tag:null,release:null,calls:[],status:'success'};
  function api(path,method='GET',body) {
    if(method!=='GET') s.calls.push([method,path]);
    const ref=sha=>({object:{type:'commit',sha}});
    if(path==='git/ref/heads/main') return ref(s.main);
    if(path.startsWith('actions/workflows/')) return {workflow_runs:[{id:1,head_sha:s.main,head_branch:'main',
      path:'.github/workflows/canonical-main-qualification.yml',event:'push',status:'completed',conclusion:'success'}]};
    if(path.startsWith('commits/')) return {total_count:1,check_runs:[{head_sha:s.main,status:'completed',
      conclusion:s.status,name:'radiusplus-main',app:{slug:'github-actions'},
      details_url:'https://github.com/'+SERVER_REPOSITORY+'/actions/runs/1/job/2'}]};
    if(path==='git/ref/tags/'+APPROVAL_TAG) return s.tag && ref(s.tag);
    if(path==='releases/tags/'+APPROVAL_TAG) return structuredClone(s.release);
    if(path==='git/refs' && method==='POST') {
      assert.equal(s.tag,null);assert.equal(body.ref,'refs/tags/'+APPROVAL_TAG);s.tag=body.sha;return;
    }
    if(path==='git/refs/tags/'+APPROVAL_TAG && method==='PATCH') {
      assert.equal(body.force,false);s.tag=body.sha;return;
    }
    if(path==='releases' && method==='POST') { s.release={...body,published_at:'now',assets:[]};return; }
    if(path.startsWith('releases/assets/') && method==='PATCH') {
      if(s.stop && body.name===MANIFEST_NAME) throw Error('interrupted');
      assert.ok(!s.release.assets.some(o=>o.name===body.name));
      const asset=s.release.assets.find(o=>String(o.id)===path.split('/').at(-1));
      asset.name=body.name;
      asset.browser_download_url='https://github.com/'+SERVER_REPOSITORY+'/releases/download/'+APPROVAL_TAG+'/'+body.name;
      return;
    }
    throw Error(method+' '+path);
  }
  function upload(name,bytes) {
    s.calls.push(['upload',name]);
    s.release.assets.push({id:s.release.assets.length+1,name,state:'uploaded',size:bytes.length,
      digest:s.corrupt?'corrupted':'sha256:'+createHash('sha256').update(bytes).digest('hex')});
    if(s.advance) s.main=a;
  }
  return {s,api,upload};
}
test('approval preview is read-only and successive publications retain history without clobber',()=>{
  const f=fixture();
  assert.equal(publish(f,a,b,json(b)),'PRECHECK_ONLY');
  assert.equal(f.s.calls.length,0);
  assert.equal(publish(f,a,b,json(b),true),'PUBLISHED');
  const writes=f.s.calls.length;
  assert.equal(publish(f,a,b,json(b),true),'ALREADY_PUBLISHED');
  assert.equal(f.s.calls.length,writes);
  f.s.main=c;
  assert.equal(publish(f,b,c,json(c),true),'PUBLISHED');
  assert.equal(f.s.tag,c);
  assert.deepEqual(f.s.release.assets.map(o=>o.name),['history-1.json',MANIFEST_NAME]);
});
test('interrupted promotion resumes with the verified asset and without repeating the upload',()=>{
  const f=fixture();
  publish(f,a,b,json(b),true);
  f.s.main=c;f.s.stop=true;
  assert.throws(()=>publish(f,b,c,json(c),true),/interrupted/);
  assert.equal(f.s.release.assets[0].name,'history-1.json');
  f.s.stop=false;
  assert.equal(publish(f,b,c,json(c),true),'PUBLISHED');
  assert.equal(f.s.calls.filter(([m])=>m==='upload').length,2);
});
test('CI, history and release protections are checked before writes',()=>{
  for(const change of [{status:'failure'},{status:'skipped'},{status:null},{main:c},{tag:c},{tag:a}]) {
    const f=fixture();Object.assign(f.s,change);
    assert.throws(()=>publish(f,a,b,json(b),true));
    assert.equal(f.s.calls.length,0);
  }
  const f=fixture();publish(f,a,b,json(b),true);
  f.s.release.immutable=true;f.s.main=c;f.s.calls=[];
  assert.throws(()=>publish(f,b,c,json(c),true));
  assert.equal(f.s.calls.length,0);
});
test('a bad staged digest or changed main preserves the prior tag and active asset',()=>{
  for(const key of ['corrupt','advance']) {
    const f=fixture();publish(f,a,b,json(b),true);f.s.main=c;f.s[key]=true;
    assert.throws(()=>publish(f,b,c,json(c),true));
    assert.equal(f.s.tag,b);assert.equal(f.s.release.assets[0].name,MANIFEST_NAME);
  }
});
test('version preparation stops on drift before writing and increments all Android builds',t=>{
  const dir=mkdtempSync(join(tmpdir(),'radiusplus-versions-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const write=(file,data)=>{mkdirSync(dirname(join(dir,file)),{recursive:true});writeFileSync(join(dir,file),data);};
  const read=file=>readFileSync(join(dir,file),'utf8');
  write('VERSION','24.0.4\n');
  const pkgs=['','backend/','frontend/','packages/shared-types/'].map(p=>p+'package.json');
  for(const file of pkgs) write(file,'{\n  "version": "24.0.4"\n}');
  const apps=['admin','agent','customer','collector','technician'].map(s=>'mobile/'+s+'_app/pubspec.yaml');
  for(const file of apps) write(file,'version: 24.0.4+17\n');
  write(apps.at(-1),'version: 24.0.3+16\n');
  assert.throws(()=>nextVersion(dir));assert.equal(read('VERSION'),'24.0.4\n');
  write(apps.at(-1),'version: 24.0.4+17\n');
  assert.equal(nextVersion(dir),'24.0.5');
  for(const file of apps) assert.equal(read(file),'version: 24.0.5+18\n');
  for(const file of pkgs) assert.equal(JSON.parse(read(file)).version,'24.0.5');
});
