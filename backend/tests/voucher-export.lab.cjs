// Run in backend only with an isolated migrated MariaDB and V24_DISPOSABLE_DB=yes.
// node --conditions=react-server --import tsx tests/voucher-export.lab.cjs
// Use --before from the previous backend checkout to demonstrate the dropped search filter.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const ts = require('typescript');
const fromBackend = createRequire(path.resolve('package.json'));
const ExcelJS = fromBackend('exceljs');
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(url.href, process.env.TEST_DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase3_export');
assert.equal(url.protocol, 'mysql:');
assert.equal(url.search, '');
const { prisma: db } = fromBackend('./src/server/db/client.ts');
const key = 'm09' + randomUUID().slice(0, 6);
const [routerId, foreign, agentId, other, profileId, batchCode] = ['R1','R2','A1','A2','P1','B1'].map(k=>key+k);
const scope = { isGlobal: false, isDenied: false, allowedRouterIds: [routerId], userId: key };
const code = ts.transpileModule(fs.readFileSync('src/app/api/hotspot/voucher/export/route.ts', 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const fixture = {
  '@/server/middleware/api-auth': { requirePermission: async permission => {
    assert.equal(permission, 'vouchers.view');
    return { authorized: true, userId: key, session: {} };
  }},
  '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => scope },
};
const handler = {};
new Function('exports', 'require', code)(handler, k => fixture[k] ?? fromBackend(k));
const filters = { routerId, agentId, profileId, batchCode, search: 'SE_%', status: 'WAITING', createdOn: '2028-02-29' };
const request = (params, format = 'pdf') => handler.GET({ url: 'http://localhost/?'+new URLSearchParams({format,...params}) });
const ids = Array.from({length: 7}, (_,i)=>key+i);
const codes = ids.map((k,i)=>k+(i===1?'SE998':'SE_%'));
async function test() {
  await db.router.createMany({data:[routerId,foreign].map((id,i)=>{
    const ip='192.0.2.'+(140+i);
    return {id,name:'Site-'+id,nasname:ip,ipAddress:ip,shortname:id,secret:randomUUID()};
  })});
  await db.agent.createMany({data:[agentId,other].map(id=>({id,name:'Agent-'+id,phone:id}))});
  await db.hotspotProfile.create({data:{id:profileId,name:profileId,costPrice:150,sellingPrice:900,speed:'1M',validityUnit:'DAYS',validityValue:1}});
  await db.hotspotVoucher.createMany({data:ids.map((id,i)=>({
    id, code:codes[i], profileId, voucherType:'username_only', batchCode:i===4?batchCode+'2':batchCode,
    routerId:i===2?foreign:routerId, agentId:i===3?other:agentId, status:i===5?'EXPIRED':'WAITING',
    snapshotSellingPrice:i===6?null:200,
    // First and last milliseconds of leap day in Aden. Two other cards sit just outside.
    createdAt:new Date(Date.parse('2028-02-28T21:00:00Z') + [0,-1,0,0,86400000,1,86399999][i]),
  }))});
  await db.radcheck.create({data:{username:codes[6],attribute:'Auth-Type',value:'Reject'}});
  const initial = await request(filters);
  assert.equal(initial.status,200);
  const {pdfData} = await initial.json();
  if (process.argv.includes('--before')) {
    assert.equal(pdfData.rows.length, 3);
    assert.ok(pdfData.rows.some(row=>row[1]===codes[1]));
    console.log('Before M09: export contained 3 rows instead of 2, including SE998 outside literal SE_% search.');
    return;
  }
  assert.equal(pdfData.rows.length,2);
  assert.deepEqual(pdfData.rows.map(row=>row[1]).sort(), [codes[0], codes[6]]);
  assert.equal(pdfData.rows.find(r=>r[1]===codes[0])[3], '200 ر.ي');
  assert.equal(pdfData.rows.find(r=>r[1]===codes[6])[3], 'غير مثبت');
  const xlsx = await request({...filters,expectedTotal:'2'}, 'excel');
  assert.equal(xlsx.status,200);
  const bytes = Buffer.from(await xlsx.arrayBuffer());
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const sheet = wb.worksheets[0];
  assert.equal(sheet.rowCount,3);
  const records = [sheet.getRow(2),sheet.getRow(3)];
  assert.deepEqual(records.map(r=>r.getCell(2).value).sort(),[codes[0],codes[6]]);
  assert.deepEqual(records.map(r=>r.getCell(5).value).sort(),[200,'غير مثبت']);
  for (const value of Object.values(filters)) {
    assert.ok(pdfData.summary.some(r=>String(r.value).includes(value)));
    assert.ok(wb.worksheets[1].getColumn(2).values.some(v=>String(v).includes(value)));
  }
  const {listVouchers} = fromBackend('./src/server/services/hotspot.service.ts');
  const list = await listVouchers({...filters,operatorScope:scope});
  assert.equal(list.total,2);
  assert.equal(list.vouchers[0].router.name, 'Site-'+routerId);
  assert.equal(list.vouchers[0].createdAt, '2028-02-29T23:59:59.999');
  assert.equal(list.vouchers[1].createdAt, '2028-02-29T00:00:00.000');
  const byDay = {routerId, agentId, profileId, operatorScope:scope};
  const daily = await listVouchers({...byDay, createdOn:filters.createdOn});
  assert.equal(daily.stats.expired,1);
  assert.equal(daily.stats.waiting,2);
  assert.equal(daily.total,3);
  assert.equal((await listVouchers({...byDay,createdOn:'2028-02-28'})).vouchers[0].code,codes[1]);
  assert.equal((await listVouchers({...byDay,createdOn:'2028-03-01'})).vouchers[0].code,codes[4]);
  assert.equal((await listVouchers(byDay)).total,5);
  for (const createdOn of ['2027-02-29','2028-04-31','2028-13-01','2028-02-29T00:00:00Z','']) {
    assert.equal((await request({...filters,createdOn})).status,400);
  }
  assert.equal((await handler.GET({url:'http://localhost/?createdOn=2028-02-29&createdOn=2028-03-01'})).status,400);
  const snapshot = list.snapshot;
  assert.match(snapshot,/^[a-f0-9]{64}$/);
  const page2 = await listVouchers({...filters,operatorScope:scope,limit:1,page:2});
  assert.equal(page2.snapshot,snapshot);
  assert.equal(page2.vouchers[0].code,pdfData.rows[1][1]);
  const bound = {...filters,expectedTotal:'2',snapshot};
  const current = await request(bound);
  assert.equal(current.status,200);
  assert.deepEqual((await current.json()).pdfData.rows,pdfData.rows);
  const currentExcel = await request(bound,'excel');
  assert.equal(currentExcel.status,200);
  const boundBytes = Buffer.from(await currentExcel.arrayBuffer());
  assert.equal((await request({...bound,search:'SE'})).status,409);
  assert.equal(list.stats.matchedValue,200);
  assert.equal(list.stats.matchedUnknown,1);
  assert.deepEqual(list.vouchers.map(v=>v.code).sort(), [codes[0],codes[6]]);
  const disabled = {...filters,status:'DISABLED'};
  const blocked = await (await request(disabled)).json();
  assert.deepEqual(blocked.pdfData.rows.map(row=>row[1]),[codes[6]]);
  assert.equal((await listVouchers({...disabled,operatorScope:scope})).total,1);
  assert.match(blocked.pdfData.rows[0][4],/معطّل/);
  await db.hotspotVoucher.update({where:{id:ids[5]},data:{status:'SOLD'}});
  const sold = {...filters,status:'SOLD'};
  assert.equal((await listVouchers({...sold,operatorScope:scope})).total,1);
  const sale = (await (await request(sold)).json()).pdfData;
  assert.equal(sale.rows[0][4],'مباع');
  assert.equal(sale.summary.find(s=>s.label==='منتهي الصلاحية').value,0);
  const soldBook = new ExcelJS.Workbook();
  await soldBook.xlsx.load(Buffer.from(await (await request(sold,'excel')).arrayBuffer()));
  assert.equal(soldBook.worksheets[0].getRow(2).getCell(7).value,'مباع');
  const selected = await (await request({...filters,ids:ids.join(',')})).json();
  assert.equal(selected.pdfData.rows.length,2);
  assert.equal((await request({...filters,routerId:foreign})).status,403);
  assert.equal((await request({...filters,expectedTotal:'3'},'excel')).status,409);
  assert.equal((await request(filters,'voucher-cards')).status,409);
  assert.equal((await request({...filters,status:'INVALID'})).status,400);
  assert.equal((await request({...filters,routerId:'all'})).status,200);
  const scoped = await (await request({...filters,routerId:'all'})).json();
  assert.equal(scoped.pdfData.rows.length,2);
  // Unrelated changes (the non-matching EXPIRED -> SOLD above) cannot invalidate a WAITING snapshot.
  assert.equal((await request(bound)).status,200);
  // Exchange membership but keep the same status, amount, total and unknown price count.
  await db.$transaction([
    db.hotspotVoucher.update({where:{id:ids[0]},data:{status:'SOLD'}}),
    db.hotspotVoucher.update({where:{id:ids[5]},data:{status:'WAITING'}}),
  ]);
  const swapped = await listVouchers({...filters,operatorScope:scope});
  assert.equal(swapped.total,2);
  assert.equal(swapped.stats.matchedValue,list.stats.matchedValue);
  assert.notEqual(swapped.snapshot,snapshot);
  const conflict = await request(bound,'excel');
  assert.equal(conflict.status,409);
  const conflictBody = await conflict.json();
  assert.equal((await request(bound)).status,409);
  assert.equal((await request({...bound,snapshot:swapped.snapshot})).status,200);
  // Keep the same IDs, but change an unknown price to genuine zero.
  await db.hotspotVoucher.update({where:{id:ids[6]},data:{snapshotSellingPrice:0}});
  assert.equal((await request({...bound,snapshot:swapped.snapshot})).status,409);
  const zero = await listVouchers({...filters,operatorScope:scope});
  assert.equal(zero.stats.matchedUnknown,0);
  assert.equal(zero.stats.matchedValue,list.stats.matchedValue);
  assert.ok((await (await request({...bound,snapshot:zero.snapshot})).json()).pdfData.rows.some(row=>row[3]==='0 ر.ي'));
  await db.agent.update({where:{id:agentId},data:{name:'Reassigned'}});
  assert.equal((await request({...bound,snapshot:zero.snapshot})).status,409);
  const renamed = await listVouchers({...filters,operatorScope:scope});
  await db.hotspotVoucher.update({where:{id:ids[5]},data:{firstLoginAt:new Date()}});
  assert.equal((await request({...bound,snapshot:renamed.snapshot})).status,409);
  console.log('PASS M09 same-count membership exchange / missing -> 0 / agent rename / login time refused with 409. Snapshot stable across pages and after nonmatching change.');
  if (process.env.M09_FIXTURES) {
    fs.writeFileSync(path.join(process.env.M09_FIXTURES,'voucher.json'), JSON.stringify({pdfData,filters,codes,snapshot,conflictBody}));
    fs.writeFileSync(path.join(process.env.M09_FIXTURES,'voucher.xlsx'), boundBytes);
  }
  const pausedAt = new Date();
  await db.hotspotVoucher.update({where:{id:ids[0]},data:{pausedAt,pauseFreeze:true,pauseDeadline:new Date(+pausedAt+3600000)}});
  const onlyPaused={batchCode,profileId,status:'PAUSED',expectedTotal:'1'};
  const pausedPdf=await request(onlyPaused);
  assert.equal(pausedPdf.status,200);
  const [frozen]=(await pausedPdf.json()).pdfData.rows;
  assert.equal(frozen[1],codes[0]);
  assert.match(frozen[4],/معلّق/);
  const frozenBook=new ExcelJS.Workbook();
  await frozenBook.xlsx.load(Buffer.from(await (await request(onlyPaused,'excel')).arrayBuffer()));
  assert.equal(frozenBook.worksheets[0].getRow(2).getCell(8).value,3600);
  console.log('PASS frozen PDF row and 3600 seconds in Excel.');
  const largeBatch = key+'large';
  for(let i=0;i<10001;i+=1000){
    const data = Array.from({length:Math.min(1000,10001-i)},(_,offset)=>{
      const marker=largeBatch+String(i+offset).padStart(5,'0');
      return {id:marker,code:marker,batchCode:largeBatch,profileId,routerId,status:'WAITING',snapshotSellingPrice:100};
    });
    await db.hotspotVoucher.createMany({data});
  }
  const started=Date.now();
  const large = await listVouchers({batchCode:largeBatch,operatorScope:scope,page:1,limit:100});
  const listMs=Date.now()-started;
  assert.equal(large.total,10001);
  assert.equal(large.vouchers.length,100);
  assert.equal(large.stats.matchedValue,1000100);
  const largeQuery = {batchCode:largeBatch,snapshot:large.snapshot,expectedTotal:'10001'};
  assert.equal((await request(largeQuery)).status,413);
  assert.equal((await request(largeQuery,'excel')).status,413);
  console.log('PASS M09 10001 cards: bounded list of 100 in '+listMs+' ms, both formats refused oversized scope with 413 before writing a file.');
  console.log('PASS M09 MariaDB: 7 records -> 2 matched in list / PDF data / parsed ExcelJS workbook. Router, agent, batch, profile, status, literal SE_%, IDs, disabled and SOLD stock, snapshot 200 vs current 900 and missing price, 400/403/409 responses.');
}
test().finally(async()=>{
  await db.radcheck.deleteMany({where:{username:{in:codes}}});
  await db.hotspotVoucher.deleteMany({where:{profileId}});
  await db.hotspotProfile.deleteMany({where:{id:profileId}});
  await db.agent.deleteMany({where:{id:{in:[agentId,other]}}});
  await db.router.deleteMany({where:{id:{in:[routerId,foreign]}}});
  await db.$disconnect();
}).catch(err=>{console.error(err);process.exitCode=1;});
