// From backend/ on an empty migrated local lab only: node --import tsx tests/phase5b-load.lab.cjs
// Timed region: in-process Next.js route plus complete response body; no client parsing or network.
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const {resolve} = require('node:path');
const fs = require('node:fs');
const {createHash,randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {performance} = require('node:perf_hooks');
const load = createRequire(resolve('package.json'));
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(process.env.TEST_DATABASE_URL, url.href);
assert.equal(url.protocol, 'mysql:');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase5b_bench');
assert.equal(url.search + url.hash, '');
const samples = Number(process.env.PHASE5B_SAMPLES || 20);
assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 50);
const {PrismaClient, Prisma} = load('@prisma/client');
const db = globalThis.prisma = new PrismaClient({
  log: [{level:'query',emit:'event'}], omit:{networkOLT:{snmpWriteCommunity:true}},
});
let queries = 0;
db.$on('query', () => queries++);
const {NextRequest} = load('next/server');
const ExcelJS = load('exceljs');
const admin = {id:'lab-operator', name:'lab-operator', username:'lab-operator', role:'SUPER_ADMIN'};
const mock = (id, exports) => {
  const filename = load.resolve(id);
  assert.ok(!require.cache[filename], filename);
  require.cache[filename] = {id:filename, filename, loaded:true, exports};
};
mock('server-only', {});
mock('@/server/middleware/api-auth', {
  checkPermission: async()=>({authorized:true}),
  requirePermission: async () => ({authorized:true, userId:admin.id, session:{user:admin}}),
});
let deliveries = [];
mock('@/server/services/notifications/whatsapp.service', {
  WhatsAppService: {async sendMessage({message}) {
    deliveries.push(message);
    await delay(15);
    throw new Error('synthetic provider down');
  }},
});
mock('@/server/services/notifications/email.service', {
  EmailService: {async send() {throw new Error('no email delivery in lab')}},
});
// Prisma uses its own native database connection. Disallow outbound JS socket requests.
const networkAttempts = [];
require('node:net').Socket.prototype.connect = function () {
  networkAttempts.push(true);
  throw new Error('External socket attempted in offline lab');
};
const users = load('@/app/api/pppoe/users/route').GET;
const online = load('@/app/api/pppoe/users/online-status/route').GET;
const detail = load('@/app/api/pppoe/users/[id]/route').GET;
const notify = load('@/app/api/pppoe/users/send-notification/route').POST;
const csv = load('@/app/api/pppoe/users/bulk/route').GET;
const sessions = load('@/app/api/sessions/route').GET;
const exportSessions = load('@/app/api/sessions/export/route').GET;
const {parseCsv} = load('@/lib/subscriber-import');
const {displayBytes} = load('@/lib/session-export-policy');
assert.equal(load('@/server/db/client').prisma, db);
const vouchers = load('@/app/api/hotspot/voucher/route').GET;
const payments = load('@/app/api/admin/laporan/route').GET;
const site = i => i % 2 ? 'lab-a' : 'lab-b';
const nas = i => '192.0.2.' + (i % 2 + 1);
const user = i => 'pp-' + String(i).padStart(5,'0');
const phone = i => '+96777' + String(i).padStart(7,'0');
const at = i => new Date(Date.UTC(2026,11,10,12,0,i));
const profileId = 'lab-profile';
const debtor = 51;
const sizes = {sessions:0, cards:0, payments:0};
const log = data => console.log(JSON.stringify(data));
const sourceFiles = [
  'src/app/api/sessions/route.ts','src/app/api/sessions/export/route.ts','src/server/services/radius/session-page.ts',
  'src/app/api/pppoe/users/route.ts','src/app/api/pppoe/users/send-notification/route.ts',
  'src/app/api/pppoe/users/bulk/route.ts','src/server/services/pppoe.service.ts',
  'src/app/api/admin/laporan/route.ts','src/server/finance/laporan.ts','src/server/services/hotspot.service.ts',
];
const digest = name => createHash('sha256').update(fs.readFileSync(name)).digest('hex');
async function initialize(){
  const [server] = await db.$queryRaw`SELECT VERSION() AS version, DATABASE() AS dbName`;
  assert.equal(server.dbName,'phase5b_bench');
  assert.match(server.version,/MariaDB/i);
  for (const model of ['pppoeUser','radacct','payment','invoice','hotspotVoucher','router','adminUser','whatsapp_providers','whatsapp_templates']) {
    assert.equal(await db[model].count(), 0, 'Provision an empty disposable lab first: ' + model);
  }
  log({event:'start', node:process.version, prisma:Prisma.prismaVersion.client, server:server.version, samples,
    concurrency:1, warmup:1, hash:digest(__filename), sources:Object.fromEntries(sourceFiles.map(f=>[f,digest(f)]))});
  await db.adminUser.create({data:{...admin,password:'unused',isActive:true}});
  await db.router.createMany({data:[1,2].map(i=>({id:site(i),name:site(i),ipAddress:nas(i),nasname:nas(i),
    shortname:site(i),secret:'unused',isActive:true,authMode:'radius'}))});
  await db.hotspotProfile.create({data:{id:profileId,name:profileId,costPrice:1,sellingPrice:2,speed:'',validityValue:1,validityUnit:'DAYS'}});
  await db.whatsapp_providers.create({data:{id:'lab-local',name:'stub',type:'dummy',apiKey:'unused',apiUrl:'https://invalid.invalid',isActive:true}});
  await db.whatsapp_templates.create({data:{id:'lab-wa',type:'invoice-reminder',name:'lab-wa',message:'{{invoiceNumber}}'}});
}
async function grow(n){
  const scale = n===15000 ? 15000 : 10000;
  const cards = n<501 ? 2 : n<10000 ? 4000 : scale;
  const paid = n<501 ? 2 : n<10000 ? 5001 : scale;
  async function add(current,target,write){
    for(let j=current;j<target;j+=250) await write(Array.from({length:Math.min(250,target-j)},(_,k)=>j+k+1));
  }
  await add(sizes.sessions,n,async ids=>{
    await db.pppoeUser.createMany({data:ids.map(i=>({
      id:user(i),name:'أحمد '+user(i),username:user(i),phone:phone(i),password:'unused',routerId:site(i),createdAt:at(-i),updatedAt:at(-i),
    }))});
    await db.radacct.createMany({data:ids.map(i=>({
      username:user(i),acctuniqueid:'uq-'+i,acctsessionid:'s-'+i,nasipaddress:nas(i),acctstarttime:at(i),
      acctsessiontime:60,acctinputoctets:BigInt(i),acctoutputoctets:BigInt(2*i),
      calledstationid:'',callingstationid:'MAC-'+i,acctterminatecause:'',framedipaddress:'192.0.2.8',
    }))});
  });
  if(sizes.sessions<debtor && n>=debtor) await db.invoice.create({data:{
    id:'lab-due',invoiceNumber:'lab-due',amount:100,status:'OVERDUE',dueDate:at(-7200),createdAt:at(-8400),userId:user(debtor),
  }});
  await add(sizes.payments,paid,async ids=>{
    await db.invoice.createMany({data:ids.map(i=>({
      id:'i-'+i,invoiceNumber:'inv-'+i,amount:100,status:'PAID',dueDate:at(0),paidAt:at(i),createdAt:at(i),
      userId:user(i<=2?i:i<=24?debtor:1+(i-1)%501),
    }))});
    await db.payment.createMany({data:ids.map(i=>({
      id:'p-'+i,invoiceId:'i-'+i,amount:100,method:'cash',status:'completed',paidAt:at(i),
    }))});
  });
  await add(sizes.cards,cards,ids=>db.hotspotVoucher.createMany({data:ids.map(i=>({
    id:'v-'+i,code:String(80000000+i),profileId,routerId:site(i),status:'WAITING',voucherType:'same',codeType:'numeric',createdAt:at(i),
  }))}));
  Object.assign(sizes,{sessions:n,cards,payments:paid});
  assert.deepEqual(await Promise.all([db.radacct.count(),db.pppoeUser.count(),db.hotspotVoucher.count(),db.payment.count()]),[n,n,cards,paid]);
  log({event:'seeded',...sizes});
}
let failures = 0;
const pct = (rows,key,p) => rows.map(r=>r[key]).sort((a,b)=>a-b)[Math.ceil(p*rows.length)-1];
const rounded = x=>Math.round(x*100)/100;
const json = data=>JSON.parse(data.toString('utf8'));
function request(handler,path,params={},body){
  const url = 'http://localhost/api/'+path+'?'+new URLSearchParams(params);
  return ()=>handler(new NextRequest(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,requestId:'bench-notice-'+randomUUID()})}:{}),
    {params:Promise.resolve({id:user(debtor)})});
}
async function measure(label,run,check,{expected=200,repeats=samples}={}){
  const rows=[];
  const statusCounts={};
  let firstError;
  for(let n=repeats===1?0:-1;n<repeats;n++){
    deliveries=[];
    const q=queries,t=performance.now();
    let status=0,bytes=Buffer.alloc(0),issue;
    try{
      const response=await run();
      status=response.status;
      bytes=Buffer.from(await response.arrayBuffer());
    }catch(error){issue=error.name}
    const row={status,ms:performance.now()-t,queries:queries-q,bytes:bytes.length};
    if(n===-1)continue;
    statusCounts[status]=(statusCounts[status]??0)+1;
    if(status!==expected)issue='HTTP '+status;
    else try{await check(bytes)}catch(error){ issue=error.message.slice(0,130) }
    if(issue) firstError??=issue;
    row.failed=!!issue;
    rows.push(row);
  }
  const failed=rows.filter(r=>r.failed).length;
  failures+=failed;
  log({event:repeats===1?'check':'measure',...sizes,label,requests:rows.length,statusCounts,expected,
    httpFailures:rows.filter(r=>r.status!==expected).length,failed,failureRate:failed/rows.length,
    ...(repeats===1?{ms:rounded(rows[0].ms)}:{p50ms:rounded(pct(rows,'ms',.5)),p95ms:rounded(pct(rows,'ms',.95))}),
    queryRange:[Math.min(...rows.map(r=>r.queries)),Math.max(...rows.map(r=>r.queries))],
    bytesRange:[Math.min(...rows.map(r=>r.bytes)),Math.max(...rows.map(r=>r.bytes))],firstError});
}
async function benchmark(n){
  const limit=Math.min(50,n);
  const selected=Array.from({length:limit},(_,k)=>user(k+1));
  await measure('users.list',request(users,'pppoe/users',{page:1,limit:50}),b=>{
    const d=json(b); assert.equal(d.total,n);assert.equal(d.summary.total,n);
    assert.deepEqual(d.users.map(u=>u.id),selected);
  });
  await measure('users.siteA',request(users,'pppoe/users',{routerId:site(1),limit:50}),b=>{
    const d=json(b);assert.equal(d.total,Math.ceil(n/2));assert.ok(d.users.every(u=>u.routerId===site(1)));
  });
  await measure('users.online',request(online,'pppoe/users/online-status',{usernames:selected.join(',')}),b=>{
    const d=json(b);assert.equal(d.onlineCount,limit);assert.deepEqual(d.online.sort(),selected);
  });
  await measure('cards.list',request(vouchers,'hotspot/voucher',{limit:50}),b=>{
    const d=json(b);assert.equal(d.total,sizes.cards);assert.equal(new Set(d.vouchers.map(v=>v.code)).size,Math.min(50,sizes.cards));
  });
  await measure('payments.list',request(payments,'admin/laporan',{type:'payment',limit:50,dateFrom:'2026-12-10',dateTo:'2026-12-10'}),b=>{
    const d=json(b);assert.equal(d.summary.total,sizes.payments);assert.equal(d.summary.collectedAmount,100*sizes.payments);
  });
  if(n>=debtor){
    await measure('users.detail',request(detail,'pppoe/users/'+user(debtor)),b=>assert.equal(json(b).user.id,user(debtor)));
    await measure('users.unpaid',request(users,'pppoe/users',{paymentStatus:'unpaid',limit:50}),b=>{
      const d=json(b);assert.equal(d.total,1);assert.deepEqual(d.users.map(u=>u.id),[user(debtor)]);
    });
    await measure('users.unpaid.csv',request(csv,'pppoe/users/bulk',{type:'export',paymentStatus:'unpaid'}),b=>{
      assert.deepEqual(parseCsv(b.toString()).slice(1).map(r=>r[0]),[user(debtor)]);
    });
    await measure('notify.slowFailure', request(notify,'pppoe/users/send-notification',{},{
      userIds:[user(debtor)],notificationType:'invoice',notificationMethod:'whatsapp',
    }),b=>{
      const d=json(b);
      assert.equal(d.details.success,0);assert.equal(d.details.failed,1);assert.deepEqual(deliveries,['lab-due']);
    });
  }
  const ids=Array.from({length:n},(_,i)=>n-i);
  for(const [label,search,expected] of [
    ['name','أحمد',ids],['phone',phone(1),[1]],['username',user(1),[1]],
  ]){
    const params={type:'pppoe',mode:'active',search};
    await measure('sessions.'+label,request(sessions,'sessions',{...params,limit:50}),b=>verifyPage(json(b),expected,0,50));
    await measure('pdf.'+label,request(exportSessions,'sessions/export',{...params,format:'pdf'}),
      b=>expected.length>10000?assert.ok(json(b).error):verifyPdf(json(b).pdfData,expected),
      {expected:expected.length>10000?422:200});
    if(label!=='name')await measure('xlsx.'+label,request(exportSessions,'sessions/export',{...params,format:'excel'}),b=>verifyXlsx(b,expected));
  }
  const overflow=n>10000;
  await measure('pdf.all',request(exportSessions,'sessions/export',{type:'pppoe',mode:'active',format:'pdf'}),
    b=>overflow?assert.ok(json(b).error):verifyPdf(json(b).pdfData,ids),{expected:overflow?422:200});
  await measure('xlsx.all',request(exportSessions,'sessions/export',{type:'pppoe',mode:'active',format:'excel'}),
    b=>overflow?assert.ok(json(b).error):verifyXlsx(b,ids),{expected:overflow?422:200,repeats:samples});
}
function sum(ids){ return ids.reduce((s,i)=>s+i,0) }
function verifyPage(d,ids,offset,limit){
  assert.equal(d.stats.total,ids.length);
  assert.equal(d.stats.totalUpload,sum(ids));assert.equal(d.stats.totalDownload,2*sum(ids));
  assert.deepEqual(d.sessions.map(s=>s.sessionId),ids.slice(offset,offset+limit).map(i=>'s-'+i));
}
function verifyPdf(d,ids){
  assert.equal(d.rows.length,ids.length);
  // Legacy PDF responses have no ID column. These fixtures use one session per account.
  const index=d.headers.indexOf('Session ID');
  if(index>=0)assert.deepEqual(d.rows.map(r=>r[index]),ids.map(i=>'s-'+i));
  assert.deepEqual(d.rows.map(r=>r[1]),ids.map(user));
  assert.equal(d.summary.find(r=>r.label==='Total').value,displayBytes(BigInt(3*sum(ids))));
}
async function verifyXlsx(bytes,ids){
  const book=new ExcelJS.Workbook();await book.xlsx.load(bytes);
  const sheet=book.worksheets[0];
  assert.equal(sheet.rowCount,ids.length+1);
  let total=0;
  ids.forEach((id,k)=>{
    const row=sheet.getRow(k+2);
    assert.equal(row.getCell(2).value,user(id));assert.equal(row.getCell(3).value,'s-'+id);
    assert.equal(row.getCell(16).value,String(3*id));total+=Number(row.getCell(16).value);
  });
  assert.equal(total,3*sum(ids));
}
async function boundary(n,routerId){
  const ids=Array.from({length:n},(_,i)=>n-i).filter(i=>!routerId||site(i)===routerId);
  assert.ok([4999,5000,5001].includes(ids.length));
  for(const [label,search] of [['name','أحمد'],['account','pp-']]){
    const params={type:'pppoe',mode:'active',search,...(routerId?{routerId}:{})};
    const prefix=['boundary',routerId||'all',ids.length,label].join('.');
    // Every table page and export is checked against a deterministic independent sequence.
    for(let start=0;start<ids.length;start+=500){
      const page=1+start/500;
      await measure(prefix+'.table.'+page,request(sessions,'sessions',{...params,limit:500,page}),
        b=>verifyPage(json(b),ids,start,500),{repeats:1});
    }
    await measure(prefix+'.pdf',request(exportSessions,'sessions/export',{...params,format:'pdf'}),
      b=>verifyPdf(json(b).pdfData,ids),{repeats:1});
    await measure(prefix+'.xlsx',request(exportSessions,'sessions/export',{...params,format:'excel'}),
      b=>verifyXlsx(b,ids),{repeats:1});
  }
}
async function main(){
  await initialize();
  for(const n of [2,501,4999,5000,5001,9997,9999,10000,10001,15000]){
    await grow(n);
    if([2,501,10000,15000].includes(n))await benchmark(n);
    else await boundary(n,n>5001?site(1):undefined);
    assert.equal(networkAttempts.length,0);
  }
  log({event:'finish',failures,externalSocketAttempts:networkAttempts.length,peakRssKiB:process.resourceUsage().maxRSS});
  if(failures)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=2}).finally(()=>db.$disconnect());
