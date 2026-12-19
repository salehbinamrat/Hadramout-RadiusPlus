// Loopback-only disaster recovery drill. Requires disposable container hrdb.
// Use a new empty database. Never issue DROP, replace data or expose a dump in the evidence.
const {execFileSync}=require('node:child_process');
const {createHash,randomUUID}=require('node:crypto');
const {mkdtempSync,writeFileSync,readFileSync,statSync,mkdirSync,rmSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {PrismaClient}=require('@prisma/client');
const sharp=require('sharp');
const assert=require('node:assert/strict');
const root=resolve(__dirname,'../..');
const db=new PrismaClient();
const docker=['--host=unix:///var/run/docker.sock','exec','-i','hrdb','sh','-ec'];
function cli(cmd,input){
 return execFileSync('docker',[...docker,'test "$MARIADB_DATABASE" = v24_test; export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"; '+cmd],
  {input:input||'',maxBuffer:250*1024*1024,timeout:150000,stdio:'pipe'});
}
const sql=(name,statement)=>cli('mariadb --batch --skip-column-names -uroot '+name,statement).toString().trim();
function verify(name){
 const history=sql(name,"SELECT migration_name,checksum,IF(finished_at IS NULL,0,1),DATE_FORMAT(started_at,'%Y%m%d%H%i%s.%f') FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY started_at;");
 execFileSync(process.execPath,[join(root,'deploy/check-migration-history.mjs'),'complete'],{input:history,stdio:'pipe'});
 const tables=sql(name,"SHOW FULL TABLES WHERE Table_type='BASE TABLE'").split('\n').map(s=>s.split('\t')[0]).sort();
 assert.ok(tables.length>100&&tables.every(t=>/^\w+$/.test(t)));
 const digest=sql(name,'CHECKSUM TABLE '+tables.map(t=>'`'+t+'`').join(','));
 assert.ok(!digest.includes('NULL'));
 return {tables:tables.length,hash:sha(digest.replaceAll(name+'.','')),history:sha(history)};
}
function sha(data){return createHash('sha256').update(data).digest('hex')}
async function run(){
 const url=new URL(process.env.DATABASE_URL);
 assert.ok(process.env.V24_DISPOSABLE_DB==='yes'&&url.hostname==='127.0.0.1'&&url.port==='3394'&&url.pathname==='/v24_test');
 const original='v24_test',id='dr_'+randomUUID().slice(0,8),dest='v24_restore_'+id;
 const safe=mkdtempSync(join(root,'../dr-'));
 const app=join(safe,'app'),stage=join(safe,'stage'),old=join(safe,'old'),storage=join(safe,'storage'),recovered=join(safe,'restored');
 const swap=action=>execFileSync('bash',[join(root,'frontend/vps-install/safe-update/swap-dirs.sh'),action,app,stage,old]);
 const picture=await sharp({create:{width:80,height:40,channels:3,background:'#70001a'}}).png().toBuffer();
 for(const path of [app,stage,storage,recovered])mkdirSync(path,{mode:0o700});
 writeFileSync(join(storage,'template.png'),picture,{mode:0o640});
 writeFileSync(join(storage,'settings.json'),JSON.stringify({timezone:'Asia/Aden',locale:'ar'}),{mode:0o600});
 for(const [p,v] of [[app,'24.0.1'],[stage,'24.0.2']])writeFileSync(join(p,'VERSION'),v);
 const user=await db.pppoeUser.findFirstOrThrow({where:{username:{startsWith:'v24_'}}});
 await db.voucherTemplate.create({data:{id,name:id,isActive:true,htmlTemplate:'<div>{{username}}</div>',backgroundImage:'data:image/png;base64,'+picture.toString('base64')}});
 await db.invoice.create({data:{id,invoiceNumber:id,userId:user.id,status:'PENDING',amount:745,dueDate:new Date()}});
 const before=verify(original);
 const start=Date.now();
 const dump=cli('mariadb-dump -uroot --single-transaction --quick --skip-lock-tables --routines --events --triggers --hex-blob v24_test');
 const file=join(safe,'assets.tar');
 execFileSync('tar',['-C',storage,'-cf',file,'.']);
 const backupMs=Date.now()-start;
 const dumpHash=sha(dump),assetHash=sha(readFileSync(file));
 const restoreStart=Date.now();
 sql(original,'CREATE DATABASE '+dest);
 assert.equal(sha(dump),dumpHash);
 sql(dest,dump);
 cli('mariadb-check -uroot --check '+dest);
 assert.equal(sha(readFileSync(file)),assetHash);
 execFileSync('tar',['-C',recovered,'-xpf',file]);
 for(const f of ['template.png','settings.json']){
   const a=join(storage,f),b=join(recovered,f);
   assert.deepEqual(readFileSync(b),readFileSync(a));
   for(const k of ['uid','gid','mode'])assert.equal(statSync(b)[k],statSync(a)[k]);
 }
 const restored=verify(dest);
 assert.deepEqual(restored,before);
 const restoreMs=Date.now()-restoreStart;
 // A write committed after the recovery point must survive file-only rollback.
 swap('apply');
 const {bookInvoiceReceipt}=require('../src/server/finance/invoice-receipt.ts');
 await db.$transaction(async tx=>{
  assert.equal((await tx.invoice.updateMany({where:{id,status:'PENDING'},data:{status:'PAID',paidAt:new Date()}})).count,1);
  await bookInvoiceReceipt(tx,{id,invoiceNumber:id,amount:745},'transfer',new Date());
 });
 const afterPayment=verify(original);
 swap('restore');swap('restore');
 assert.equal(readFileSync(join(app,'VERSION'),'utf8'),'24.0.1');
 assert.deepEqual(verify(original),afterPayment);
 assert.equal(await db.transaction.count({where:{reference:'INV-'+id,amount:745}}),1);
 assert.equal((await db.payment.findUniqueOrThrow({where:{invoiceId:id}})).status,'completed');
 assert.equal(sql(dest,"SELECT status FROM invoices WHERE id='"+id+"'"),'PENDING');
 assert.equal(sql(original,"SELECT status FROM invoices WHERE id='"+id+"'"),'PAID');
 console.log(JSON.stringify({backupMs,restoreMs,bytes:dump.length,tables:before.tables,migrations:Object.keys(require('../../deploy/migrations-v24.json')).length,
  restoredChecksum:restored.hash,sourceChecksum:before.hash,filesVerified:2,modeUidGid:true,receiptAfterRollback:745,originalPayment:'completed',snapshotInvoice:'PENDING'}));
 rmSync(safe,{recursive:true});
}
run().catch(e=>{console.error(e.name,e.code,e.stack?.split('\n').filter(l=>l.includes('v242-restore.cjs:')).slice(0,3));process.exitCode=1}).finally(()=>db.$disconnect());
