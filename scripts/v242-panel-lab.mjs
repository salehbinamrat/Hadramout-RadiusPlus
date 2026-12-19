// Disposable loopback lab only. Exercises the real panel and route with a lab adapter
// in place of remote Git, privileged commands and systemd. Not a VM acceptance test.
import {createRequire} from 'node:module';
import {createHash,generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,renameSync,existsSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {SERVER_REPOSITORY,verifySignedRelease,safeReleaseTree,releaseMessage,readSupervisorStatus} from '../backend/src/server/server-update-policy.ts';
const root=process.cwd(), local='127.0.0.1', admin='http://127.0.0.1:3700', backend='http://127.0.0.1:3001';
const u=new URL(process.env.DATABASE_URL);
assert.ok(process.env.V24_DISPOSABLE_DB==='yes'&&u.hostname===local&&u.port==='3394'&&u.pathname==='/v24_test');
const require=createRequire(join(root,'backend/package.json'));
const {PrismaClient}=require('@prisma/client'),bcrypt=require('bcryptjs'),{chromium}=require('playwright'),{build}=require('esbuild');
const db=new PrismaClient();
const id='panel-'+randomUUID().slice(0,8),password=randomUUID();
const dir=mkdtempSync(join(root,'../panel-drill-')),app=join(dir,'app'),statusFile=join(dir,'status.json');
const stage=()=>join(dir,'staged-'+runs),previous=()=>join(dir,'previous-'+runs);
const git=(...args)=>execFileSync('git',args,{maxBuffer:128*1024*1024});
const sha=b=>createHash('sha256').update(b).digest('hex');
const gitText=(...a)=>git(...a).toString().trim();
const baseline=process.argv[2],commit=process.argv[3];
for(const x of [baseline,commit])assert.match(x,/^[a-f0-9]{40}$/);
git('merge-base','--is-ancestor',baseline,commit);
const archive=git('archive','--format=tar',commit);
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const pub=publicKey.export({type:'spki',format:'pem'});
const offer={repository:SERVER_REPOSITORY,branch:'main',schemaPolicy:'unchanged',labAccepted:true,commit,tree:gitText('rev-parse',commit+'^{tree}'),archiveSha256:sha(archive),archiveSize:archive.length,fromVersion:'24.0.1',version:'24.0.2',platform:process.platform+'-'+process.arch,keyId:'fixture',notes:'اختبار محلي معزول',expiresAt:new Date(Date.now()+3600000).toISOString()};
const signed={...offer,signature:sign(null,releaseMessage(offer),privateKey).toString('base64')};
const release=createServer((req,res)=>res.end(req.url==='/artifact'?archive:JSON.stringify(signed)));
const start=async srv=>{srv.listen(0,local);await once(srv,'listening');return 'http://'+local+':'+srv.address().port};
const base=await start(release);
const getRelease=async()=>verifySignedRelease(await (await fetch(base+'/manifest')).json(),pub);
const version=()=>readFileSync(join(app,'VERSION'),'utf8').trim();
const gitTarget=()=>version()===offer.version?commit:baseline;
const status=()=>readSupervisorStatus(()=>readFileSync(statusFile,'utf8'));
const history=[];
let service,browser,server,runs=0,actor,operationId,worker;
function save(phase,step,extra={}){
 const state={operationId,phase,step,localCommit:baseline,targetCommit:commit,...extra};
 writeFileSync(statusFile+'.tmp',JSON.stringify(state));renameSync(statusFile+'.tmp',statusFile);
 if(phase!=='running')history.unshift(status());
}
function extract(bytes,ref,p){
 assert.ok(safeReleaseTree(git('ls-tree','-rz',ref).toString()));
 mkdirSync(p);execFileSync('tar',['-xf','-','-C',p],{input:bytes});
 execFileSync(process.execPath,[join(root,'deploy/check-migration-history.mjs'),'files',p]);
}
async function runServer(){
 const basePath=version()==='24.0.1'?resolve(root,'../base'):root;
 const exe=join(basePath,'backend/.next/standalone/backend/server.js');
 service=spawn(process.execPath,[exe],{env:{...process.env,SALFANET_APP_DIR:app,HOSTNAME:local,PORT:'17301'},stdio:'ignore'});
 for(let i=0;i<60;i++){
  const health=await fetch('http://127.0.0.1:17301/api/health',{signal:AbortSignal.timeout(3000)}).then(r=>r.json()).catch(()=>null);
  if(health?.version===version()&&health.dbReady&&health.status==='ok'){console.log('Healthy backend',version());return;}
  await wait(250);
 }
 throw Error('Standalone health failed');
}
async function stop(){
 if(service&&service.exitCode===null&&service.signalCode===null){const end=once(service,'exit');service.kill();await end;}
}
const swap=mode=>execFileSync('bash',[join(root,'frontend/vps-install/safe-update/swap-dirs.sh'),mode,app,stage(),previous()]);
async function deploy(){
 save('running','download');
 const trusted=await getRelease();assert.equal(trusted.commit,commit);
 const bytes=Buffer.from(await (await fetch(base+'/artifact')).arrayBuffer());
 assert.equal(bytes.length,trusted.archiveSize);assert.equal(sha(bytes),trusted.archiveSha256);
 save('running','stage');extract(bytes,commit,stage());
 save('running','migration');
 const historyRows=await db.$queryRawUnsafe("SELECT migration_name,checksum,IF(finished_at IS NULL,0,1) AS done,DATE_FORMAT(started_at,'%Y%m%d%H%i%s.%f') AS t FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY started_at");
 execFileSync(process.execPath,[join(root,'deploy/check-migration-history.mjs'),'complete',stage()],{input:historyRows.map(row=>Object.values(row).join('\t')).join('\n')});
 save('running','backup');
 const dump=execFileSync('docker',['--host=unix:///var/run/docker.sock','exec','hrdb','sh','-ec','test "$MARIADB_DATABASE" = v24_test && MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb-dump -uroot --single-transaction --quick --triggers --hex-blob v24_test'],{maxBuffer:128*1024*1024});
 const path=join(dir,'dump-'+runs);writeFileSync(path,dump,{mode:0o600});
 assert.ok(dump.length>1000&&sha(dump)===sha(readFileSync(path)));
 save('running','switch');await stop();swap('apply');save('running','health');
 await runServer();
 if(runs===1){
  console.log('Injected a failed final health gate');
  save('running','rollback');await stop();swap('restore');await runServer();assert.equal(version(),'24.0.1');
  save('error','rollback',{errorCode:'recovered'});
 } else save('done','complete',{newCommit:commit});
}
const adapter={
 checkAuth:async()=>({authorized:true,userId:actor.id,session:{user:actor}}),prisma:db,getAppVersion:version,
 readServerUpdateStatus:status,readUpdateHistory:()=>history,REQUEST_COMMAND:'fixture-request',
 readApprovedUpdate:async()=>{
  const a=await getRelease(),ready=!!a,hasUpdate=ready&&version()===a.fromVersion;
  return {ready,hasUpdate,approval:hasUpdate?a:null,installedVersion:version(),mainCommit:commit,localCommit:gitTarget(),remoteCommit:commit,commits:[{subject:offer.notes,hash:commit}]};
 },
 execFileSync:(cmd,argv)=>{
  const [target,digest,op,who]=argv.slice(-4);
  assert.equal(target,commit);assert.equal(digest,offer.archiveSha256);assert.equal(who,sha(id));
  assert.match(op,/^[a-f0-9]{32}$/);assert.notEqual(status().phase,'running');
  writeFileSync(join(dir,op),who,{flag:'wx',mode:0o600});
  operationId=op;runs++;save('running','preflight');
  worker=deploy().catch(e=>{console.error('job failed',e.name,e.stack.split('\n').find(x=>x.includes('v242-panel-lab')));save('error','rollback',{errorCode:'rollback'});});
 }
};
try {
 extract(git('archive','--format=tar',baseline),baseline,app);
 await runServer();
 await db.adminUser.create({data:{id,username:id,name:id,password:await bcrypt.hash(password,10),role:'SUPER_ADMIN',isActive:true}});
 const front=join(root,'frontend');
 const panel=await build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import {ServerUpdatePanel} from './src/components/admin/ServerUpdatePanel';createRoot(document.getElementById('root')).render(<ServerUpdatePanel/>);",resolveDir:front,loader:'tsx'},tsconfig:join(front,'tsconfig.json'),bundle:true,write:false,jsx:'automatic',platform:'browser',define:{'process.env.NEXT_PUBLIC_API_URL':'""'}});
 const route=await build({entryPoints:[join(root,'backend/src/app/api/admin/system/changelog/route.ts')],format:'cjs',bundle:true,platform:'node',write:false,external:['next/server'],tsconfig:join(root,'backend/tsconfig.json'),plugins:[{name:'loopback-only',setup(b){
  b.onResolve({filter:/^(@\/server\/(middleware\/api-auth|db\/client|app-version|server-update)|node:child_process)$/},()=>({path:'lab',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'module.exports=adapter'}));
 }}]});
 const mod={};new Function('module','require','adapter',route.outputFiles[0].text)(mod,require,adapter);
 server=createServer(async(req,res)=>{
  try{
   if(req.url==='/'){res.setHeader('content-type','text/html;charset=utf-8');return res.end('<html lang="ar" dir="rtl"><div id="root"></div><script src="/ui"></script></html>')}
   if(req.url==='/ui'){res.setHeader('content-type','application/javascript');return res.end(panel.outputFiles[0].contents)}
   if(!req.url.startsWith('/api/admin/system/changelog')){res.writeHead(404);return res.end()}
   const headers={cookie:req.headers.cookie||''};
   const valid=await fetch(backend+'/api/admin/system/changelog?action=status',{headers});
   if(!valid.ok){res.writeHead(valid.status);return res.end()}
   actor=(await (await fetch(admin+'/api/auth/session',{headers})).json()).user;
   assert.equal(actor.id,id);
   let body='';for await(const chunk of req)body+=chunk;
   const url=new URL(req.url,'http://127.0.0.1');
   const response=await mod.exports[req.method]({nextUrl:url,headers:new Headers(req.headers),json:async()=>JSON.parse(body)});
   res.writeHead(response.status,{'content-type':'application/json'});res.end(await response.text());
  }catch(e){console.error('HTTP error',e.name);res.writeHead(503);res.end()}
 });
 const origin=await start(server);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
 const page=await browser.newPage();page.setDefaultTimeout(90000);
 const api=page.context().request;
 const csrf=await (await api.get(admin+'/api/auth/csrf')).json();
 await api.post(admin+'/api/auth/callback/credentials',{form:{csrfToken:csrf.csrfToken,username:id,password,json:'true'}});
 assert.equal((await api.get(backend+'/api/admin/system/changelog?action=status')).status(),200);
 console.log('Synthetic login and authenticated standalone status OK');
 await page.goto(origin);
 const button=name=>page.getByRole('button',{name,exact:true});
 for(const end of ['فشل التحديث وأعيد الإصدار السابق','اكتمل التحديث وفحص الصحة']){
  await button('تحديث الآن').click();
  await button('نعم، حدّث الآن').click();
  await page.getByText('التحديث جارٍ على الخادم',{exact:true}).waitFor();
  await page.reload();
  await page.getByText(end,{exact:false}).first().waitFor();
  await worker;
  if(runs===1){assert.equal(status().recovered,true);await button('التحقق من التحديثات').click();}
 }
 assert.equal(runs,2);assert.equal(version(),'24.0.2');assert.equal(status().phase,'done');
 await page.reload();await page.getByText('الحالي 24.0.2',{exact:false}).first().waitFor();
 console.log('PASS: real panel, two confirmations, refresh, local signed download, migration history checked, database dump, failed gate with recovery, retry and healthy new version.');
} finally {
 await worker;await stop();await browser?.close();server?.close();release.close();
 await db.adminUser.deleteMany({where:{id}});await db.$disconnect();rmSync(dir,{recursive:true,force:true});
}
