import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import {verifySignedRelease, releaseMessage, SERVER_REPOSITORY, safeReleaseTree, isUpgrade} from '../src/server/server-update-policy.ts';

const key=generateKeyPairSync('ed25519');
const pub=key.publicKey.export({type:'spki',format:'pem'});
const now=Date.parse('2026-12-18T12:00:00.000Z');
const base={repository:SERVER_REPOSITORY,branch:'main',schemaPolicy:'unchanged',labAccepted:true,
 commit:'c'.repeat(40),tree:'d'.repeat(40),archiveSha256:'e'.repeat(64),archiveSize:1024,
 fromVersion:'24.0.1',version:'24.0.2',platform:process.platform+'-'+process.arch,
 expiresAt:'2026-12-19T00:00:00.000Z',notes:'تجربة محلية',keyId:'fixture'};
function signed(x={}) {
 const v={...base,...x};
 return {...v,signature:sign(null,releaseMessage(v),key.privateKey).toString('base64')};
}
test('release is tied to a trusted Ed25519 key, exact archive, time and compatibility',()=>{
 const ok=signed();
 assert.equal(verifySignedRelease(ok,pub,now).version,base.version);
 assert.equal(verifySignedRelease(base,pub,now),null);
 assert.equal(verifySignedRelease(ok,generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}),now),null);
 for(const change of [{notes:'x'},{commit:'a'.repeat(40)},{archiveSize:1025},{keyId:'other'},{signature:ok.signature+'!'},{unexpected:'field'}])
  assert.equal(verifySignedRelease({...ok,...change},pub,now),null);
 for(const bad of [{fromVersion:'24.0.2'},{fromVersion:'25.0.0'},{version:'024.0.3'},{platform:'other'},{schemaPolicy:'reset'},{archiveSize:0},{archiveSize:2**32},{expiresAt:'2026-12-18T12:00:00.000Z'},{labAccepted:false}])
  assert.equal(verifySignedRelease(signed(bad),pub,now),null);
 assert.ok(isUpgrade('24.0.9','24.0.10'));
});
test('only normal tracked files and safe relative paths enter the staging tree',()=>{
 const row=(p,mode='100644')=>mode+' blob '+'a'.repeat(40)+'\t'+p+'\0';
 assert.ok(safeReleaseTree(row('VERSION')+row('backend/.env.example')+row('scripts/بناء.sh','100755')));
 for (const p of ['.git/config','./z','../escape','a/../x','a//b','a/.env','frontend/.env.local','/root','a\\b','bad\nx'])
  assert.equal(safeReleaseTree(row(p)),false);
 for(const mode of ['120000','160000']) assert.equal(safeReleaseTree(row('link',mode)),false);
});
