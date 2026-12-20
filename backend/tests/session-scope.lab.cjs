// Run from backend/ with node --import tsx tests/session-scope.lab.cjs.
// Empty migrated local MariaDB only. Authentication is synthetic, the scope comes from MariaDB.
const assert = require('node:assert/strict');
const {NextRequest} = require('next/server');
const ExcelJS = require('exceljs');
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.href, process.env.TEST_DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(url.protocol, 'mysql:');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase5b_b09');
assert.equal(url.search + url.hash, '');

const operator = 'b09-viewer';
function stub(id, exports) {
  const filename = require.resolve(id);
  require.cache[filename] = { id:filename, filename, loaded:true, exports };
}
stub('server-only', {});
stub('@/server/middleware/api-auth', {
  requirePermission: async key => {
    assert.ok(['sessions.view','customers.view'].includes(key));
    return {authorized:true,userId:operator,session:{user:{id:operator}}};
  },
});
const {prisma:db} = require('@/server/db/client');
const {GET:users} = require('@/app/api/pppoe/users/route');
const {GET:read} = require('@/app/api/sessions/route');
const {GET:download} = require('@/app/api/sessions/export/route');
async function request(params, status=200, page=false) {
  const url = 'http://localhost/api/sessions' + (page ? '' : '/export') + '?' + new URLSearchParams(params);
  const response = await (page ? read : download)(new NextRequest(url));
  assert.equal(response.status, status);
  return response;
}
async function parity(search, expected, routerId) {
  const filter = {mode:'active',type:'pppoe',search,...(routerId ? {routerId} : {})};
  const table = await (await request(filter,200,true)).json();
  const pdf = (await (await request({...filter,format:'pdf'})).json()).pdfData;
  const sheet = new ExcelJS.Workbook();
  await sheet.xlsx.load(Buffer.from(await (await request(filter)).arrayBuffer()));
  const rows = sheet.worksheets[0].getSheetValues().slice(2);
  assert.deepEqual(table.sessions.map(r=>r.sessionId),expected);
  assert.deepEqual(pdf.rows.map(r=>r[pdf.headers.indexOf('Session ID')]),expected);
  assert.deepEqual(rows.map(r=>r[3]),expected);
  assert.equal(table.stats.totalBandwidth,3*expected.length);
  assert.equal(pdf.summary.find(s=>s.label==='Total').value,3*expected.length+' B');
  assert.equal(rows.reduce((n,r)=>n+Number(r[16]),0),3*expected.length);
}
const router = (id,ip) => ({id,name:id,shortname:id,nasname:ip,ipAddress:ip,secret:'unused',authMode:'radius'});
const a = router('b09-A','192.0.2.1'), b = router('b09-B','192.0.2.2');
const area = 'b09-east';
const account = (id,routerId,areaId) => ({id,username:id,password:'unused',phone:'+967770123456',
  name:'أحمد '+id,routerId,areaId});
const start = new Date('2026-12-10T12:00:00Z');
const record = (id,username,nasipaddress) => ({
  username,acctsessionid:id,acctuniqueid:id,nasipaddress,acctstarttime:start,acctsessiontime:60,
  acctinputoctets:1n,acctoutputoctets:2n,calledstationid:'',callingstationid:'MAC-'+id,acctterminatecause:'',framedipaddress:'192.0.2.9',
});
// Hold A after its response has arrived to model an out-of-order delivery.
// Check the actual payloads, including the area filter on both routes.
async function reversedDelivery(handler,path,key){
  const requests = [];
  const send = async router => {
    const req = new NextRequest('http://localhost/api/'+path+'?routerId='+router.id);
    const res = await handler(req);
    assert.equal(res.status,200);
    const rows = (await res.json())[key];
    assert.ok(rows.every(row => (row.router?.id || row.routerId) === router.id));
    return rows.map(row => row.username);
  };
  const start = performance.now();
  const first = send(a);
  const second = send(b);
  const fast = await second;
  const fastMs = Math.round(performance.now()-start);
  requests.push('B');
  await new Promise(resolve => setTimeout(resolve,80));
  const slow = await first;
  const slowMs = Math.round(performance.now()-start);
  requests.push('A');
  assert.deepEqual(fast,['u-B']);
  assert.deepEqual(slow,key==='sessions'?['u-A','u-A']:['u-A']);
  console.log(JSON.stringify({path,requests,fastMs,slowMs,heldMs:80}));
}
async function main(){
  assert.equal((await db.$queryRaw`SELECT DATABASE() AS dbName`)[0].dbName,'phase5b_b09');
  for(const key of ['adminUser','router','pppoeArea','pppoeUser','radacct'])assert.equal(await db[key].count(),0);
  await db.pppoeArea.create({data:{id:area,name:area}});
  await db.router.createMany({data:[a,b]});
  await db.adminUser.create({data:{id:operator,username:operator,name:operator,password:'unused',role:'VIEWER',areaId:area,collectorRouterIds:[a.id]}});
  await db.pppoeUser.createMany({data:[account('u-A',a.id,area),account('u-B',b.id,area),account('u-C',a.id,null)]});
  await db.radacct.createMany({data:[
    record('one','u-A',a.nasname),record('two','u-A',a.nasname),record('other-site','u-B',b.nasname),
    record('other-area','u-C',a.nasname),record('removed','former',a.nasname),record('mt-sync-old','u-A',a.nasname),
    {...record('closed','u-A',a.nasname),acctstoptime:start},
  ]});
  const ids = ['two','one'];
  for(const q of ['أحمد','770123456','u-A','192.0.2.9','MAC-'])await parity(q,ids);
  await parity('أحمد',ids,a.id);
  await parity('%',[]);
  await parity('u-B',[]);
  await request({routerId:b.id},403);
  const history = async () => (await (await request({mode:'history',format:'pdf'})).json()).pdfData.rows.map(r=>r.at(-1));
  assert.deepEqual(await history(),['closed','mt-sync-old','two','one']);
  await db.adminUser.update({where:{id:operator},data:{collectorRouterIds:[a.id,b.id]}});
  await reversedDelivery(read,'sessions','sessions');
  await reversedDelivery(users,'pppoe/users','users');
  await db.router.create({data:{...router('b09-overlap','192.0.2.3'),ipAddress:a.nasname}});
  await request({mode:'active'},409);
  await request({routerId:a.id},409);
  await db.adminUser.update({where:{id:operator},data:{isActive:false}});
  await request({mode:'active'},403);
  await db.adminUser.update({where:{id:operator},data:{isActive:true,role:'SUPER_ADMIN'}});
  assert.ok((await history()).includes('removed'));
  console.log('PASS scoped session table, Excel and PDF payload: Arabic, phone, literal search, duplicate account, NAS, branch, history and disabled scope.');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.$disconnect());
