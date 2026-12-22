// Run from backend on a disposable, migrated MariaDB using
// node --conditions=react-server --import tsx tests/print-stock.lab.cjs
// With --before, run from the original 24.0.3 backend against the synthetic fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const ts = require('typescript');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');

const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(url.href, process.env.TEST_DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase2_print');
assert.equal(url.protocol, 'mysql:');
assert.equal(url.search, '');
const original = process.argv.includes('--before');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-print-'));
process.env.PRINT_JOBS_STORE_DIR = dir;
const fromBackend = createRequire(path.resolve('package.json'));
const { prisma: db } = fromBackend('./src/server/db/client.ts');
const root = 'print' + randomUUID().slice(0, 8);
const scope = { isGlobal: true, isDenied: false, allowedRouterIds: null, userId: root };
function route(file) {
  const content = fs.readFileSync(path.resolve('src/app/api/hotspot/voucher', file, 'route.ts'), 'utf8');
  const code = ts.transpileModule(content, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const auth = {
    '@/server/middleware/api-auth': { requirePermission: async () => ({ authorized: true, userId: root, session: {} }) },
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => scope },
  };
  const result = {};
  new Function('exports', 'require', code)(result, key => auth[key] ?? fromBackend(key));
  return result;
}
const parent = route('print-jobs');
const child = route('print-jobs/[id]');
const direct = route('print-html');
const make = (body) => parent.POST({ headers: new Headers(), json: async () => ({ batchCode: root, templateId: root, ...body }) });
const ctx = id => ({ params: Promise.resolve({ id }) });
const get = (id, q = '') => child.GET({ url: 'http://localhost/?' + q }, ctx(id));
const patch = (id, action, chunkIndex, attemptId) => child.PATCH({ json: async () => ({ action, chunkIndex, attemptId }) }, ctx(id));
const detail = async id => (await (await get(id)).json()).job;
const set = (code,data) => db.hotspotVoucher.update({where:{code},data});
async function expect(response, status) {
  const r = await response;
  if (r.status !== status) throw new Error('Expected ' + status + ' got ' + r.status + ' ' + (await r.text()).slice(0,155));
  return r;
}
const create = async body => (await (await expect(make(body), 201)).json()).job;
async function checkFiles(codes) {
  const sharp = require('sharp');
  const { Workbook } = require('exceljs');
  const items = ['username','profile','qr'].map((field,n) => ({
    id:field,field,x:n===2?41:2,y:n===1?14:3,width:n===2?16:36,height:n===2?16:8,
    fontPt:10,color:'#112233',bold:true,align:'center',text:'',
  }));
  const visualConfig = {size:{width:60,height:26},mode:'username-only',fit:'cover',items,a4:{columns:3,rows:7,gapMm:2,marginMm:5}};
  const image = await sharp({create:{width:960,height:416,channels:3,background:'#cae5e0'}}).png().toBuffer();
  const backgroundImage = 'data:image/png;base64,' + image.toString('base64');
  const saved = await db.voucherTemplate.findUniqueOrThrow({where:{id:root}});
  await db.voucherTemplate.update({where:{id:root},data:{ visualConfig,backgroundImage,htmlTemplate:
    '<div class="hr-voucher-card" style="position:relative;width:60mm;height:26mm;border:0.2mm solid #e5e7eb;"><img src="{{backgroundImage}}" /><span style="position:relative">{{username}}</span></div>' }});
  const original = codes[0], testCode = '000046' + root;
  await set(original,{code:testCode});
  const selected = [testCode,...codes.slice(1,100)].reverse();
  const args = { codes:selected, templateId:null };
  const htmlJob = await create({...args,format:'html'});
  const preview = await (await expect(get(htmlJob.id,'chunk=0'),200)).json();
  assert.equal(preview.count,100);
  assert.equal(preview.html.split('class="voucher-container"').length-1,5);
  assert.equal(preview.html.split(backgroundImage).length,2);
  assert.ok(!preview.html.includes('border:0.2mm'));
  for (const [paper, n, pages] of [['a4',100,5],['58',2,2],['80',1,1]]) {
    const job = await create({...args,codes:selected.slice(0,n),format:'pdf',paper});
    const res = await expect(get(job.id,'chunk=0'),200);
    assert.equal(res.headers.get('content-type'),'application/pdf');
    assert.equal(res.headers.get('X-Print-Attempt'),null);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.toString('latin1').match(/\/Type \/Page\b/g).length,pages);
    assert.equal((await detail(job.id)).status,'completed');
  }
  const other = root+'b';
  await db.voucherTemplate.create({data:{id:other,name:other,htmlTemplate:saved.htmlTemplate,visualConfig,backgroundImage}});
  await db.hotspotProfile.create({data:{id:other,name:other,costPrice:150,sellingPrice:200,speed:'1M',
    validityUnit:'DAYS',validityValue:1,voucherTemplateId:other}});
  const alternating = {code:{in:selected.filter((_,i)=>i%2)}};
  await db.hotspotVoucher.updateMany({where:alternating,data:{profileId:other}});
  for (const [groupByTemplate,pages] of [[false,100],[true,6]]) {
    const job = await create({...args,format:'pdf',paper:'a4',groupByTemplate});
    assert.equal(job.chunks[0].pageCount,pages);
    const res = await expect(get(job.id,'chunk=0'),200);
    assert.equal(Buffer.from(await res.arrayBuffer()).toString('latin1').match(/\/Type \/Page\b/g).length,pages);
  }
  await db.hotspotVoucher.updateMany({where:alternating,data:{profileId:root}});
  const versioned=await create({...args,format:'pdf'});
  await expect(get(versioned.id,'chunk=0'),200);
  await db.voucherTemplate.update({where:{id:root},data:{backgroundImage:null}});
  await expect(get(versioned.id,'chunk=0&expectedStatus=rendered'),409);
  const xlsx = await create({...args,format:'xlsx'});
  const file = await expect(get(xlsx.id,'chunk=0'),200);
  const wb = new Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  assert.equal(wb.worksheets[0].rowCount,101);
  assert.deepEqual(wb.worksheets[0].getColumn(1).values.slice(2),selected);
  assert.equal((await detail(xlsx.id)).chunks[0].status,'rendered');
  await expect(get(xlsx.id,'chunk=0&expectedStatus=rendered'),200);
  assert.equal(await db.hotspotVoucher.count({where:{batchCode:root}}),501);
  await set(testCode,{code:original});
  await expect(get(xlsx.id,'chunk=0'),409);
  await db.voucherTemplate.update({where:{id:root},data:{htmlTemplate:saved.htmlTemplate,backgroundImage:null}});
  console.log('100 selected vouchers, borderless HTML, A4/58/80 PDF, XLSX order, retry and conflict passed.');
}
async function main() {
  await db.router.create({data:{id:root,name:root,shortname:root,nasname:'192.0.2.38',ipAddress:'192.0.2.38',secret:randomUUID()}});
  await db.agent.createMany({data:[root,root+'other'].map(id=>({id,name:id,phone:id,routerId:root}))});
  await db.voucherTemplate.create({data:{ id:root,name:root,htmlTemplate:
    '<div class="hr-voucher-card" style="width:48mm;height:30mm">اختبار محلي · {{serial}} · {{price}} ر.ي · {{username}} · {{agentContact}}</div>' }});
  await db.hotspotProfile.create({data:{id:root,name:root,costPrice:150,sellingPrice:200,speed:'1M',
    validityUnit:'DAYS',validityValue:1,voucherTemplateId:root}});
  const codes = Array.from({length:501},(_,i)=>root+String(i+1).padStart(4,'0'));
  const last = codes[500], when = new Date();
  await db.hotspotVoucher.createMany({data:codes.map(code=>({id:code,profileId:root,code,batchCode:root,createdAt:when,
    routerId:root, agentId:code===codes[0]?root:null, snapshotSellingPrice:200,voucherType:'username_only'}))});
  if (!original) await checkFiles(codes);
  const { id, totalVouchers, chunks } = await create({ chunkSize:500 });
  assert.equal(totalVouchers,501);
  assert.deepEqual(chunks.map(c=>c.count),[500,1]);
  await db.hotspotProfile.update({where:{id:root},data:{sellingPrice:400}});
  const first = await expect(get(id, 'chunk=0'),200);
  const firstId = first.headers.get('X-Print-Attempt');
  const output = await first.json();
  assert.equal(output.count, 500);
  assert.equal(output.html.match(/200 ر.ي/g)?.length,500);
  assert.equal(new Set(output.html.match(new RegExp(root+'[0-9]{4}', 'g'))).size,500);
  assert.ok(!output.html.includes(last));
  if (original) {
    await set(last,{status:'ACTIVE',firstLoginAt:new Date()});
    const leaked = await (await expect(get(id,'chunk=1'),200)).json();
    assert.ok(leaked.html.includes(last));
    console.log('Before M14: selected 501, printed 500, activated card 501, part 2 still returned card 501. HTTP 200.');
    return;
  }
  const textPayload = { codes:[codes[0]], voucherIds:[codes[0]], output:'thermal-text' };
  const checked = await (await expect(direct.POST({json:async()=>textPayload}),200)).json();
  assert.equal(checked.cards[0].sellingPrice,200);
  assert.equal(checked.cards[0].password,'');
  const {directVoucherPrint} = fromBackend('./src/server/services/voucher-print-direct.ts');
  await expect(directVoucherPrint(textPayload,{agentId:root}),200);
  const confirm = { ...textPayload, output:'confirm-print', times:checked.times };
  const confirmed = await (await expect(directVoucherPrint(confirm,{agentId:root}),200)).json();
  assert.deepEqual(confirmed, { success:true, confirmed:true });
  await expect(directVoucherPrint({...confirm,times:[0]},{agentId:root}),409);
  await expect(directVoucherPrint(confirm,{agentId:root+'other'}),409);
  await expect(directVoucherPrint({...confirm, voucherIds:undefined},{agentId:root}),400);
  const thermal = { ...textPayload, output:'thermal-raster', paper:'58', templateId:root };
  await expect(directVoucherPrint({...thermal,paper:'a4'},{agentId:root}),400);
  await expect(directVoucherPrint({...thermal,voucherIds:['old']},{agentId:root}),409);
  await expect(directVoucherPrint(thermal,{agentId:root+'other'}),409);
  const rendered = await (await expect(directVoucherPrint(thermal,{agentId:root}),200)).json();
  assert.deepEqual(rendered.times,checked.times);
  const {finishAgentPrint} = fromBackend('./src/server/services/agent-print-attempt.ts');
  assert.ok(!rendered.parts[0].includes(root+' · '+root));
  await db.agent.update({where:{id:root},data:{allowedProfileIds:'[]'}});
  await expect(directVoucherPrint(thermal,{agentId:root}),409);
  await db.agent.update({where:{id:root},data:{allowedProfileIds:JSON.stringify([root]),printContact:true}});
  const tracked = await (await expect(directVoucherPrint({...thermal,trackAttempt:true},{agentId:root}),200)).json();
  assert.ok(tracked.parts[0].includes(root+' · '+root));
  const attempt = tracked.attemptId;
  assert.match(attempt,/^print_/);
  const log = await db.activityLog.findUniqueOrThrow({where:{id:attempt}});
  assert.equal(log.status,'UNKNOWN');
  const info=JSON.parse(log.metadata);
  assert.deepEqual(info.voucherIds,[codes[0]]);
  assert.equal(info.templates[0].id,root);
  assert.ok(Date.parse(info.templates[0].version));
  assert.equal(info.paper,'58');
  assert.equal(await finishAgentPrint(root+'other',attempt,'CONFIRMED'),false);
  assert.equal(await finishAgentPrint(root,attempt,'FAILED'),true);
  assert.equal(await finishAgentPrint(root,attempt,'FAILED'),true);
  assert.equal(await finishAgentPrint(root,attempt,'CONFIRMED'),false);
  const next = await (await expect(directVoucherPrint({...thermal,trackAttempt:true},{agentId:root}),200)).json();
  assert.notEqual(next.attemptId,attempt);
  assert.equal((await db.hotspotVoucher.findUniqueOrThrow({where:{id:codes[0]}})).agentPrintCount,0);
  assert.equal(await finishAgentPrint(root,next.attemptId,'CONFIRMED'),true);
  assert.equal(await finishAgentPrint(root,next.attemptId,'CONFIRMED'),true);
  const printed = await db.hotspotVoucher.findUniqueOrThrow({where:{id:codes[0]}});
  assert.equal(printed.agentPrintCount,1);
  const share={...thermal,output:'share-pdf',paper:'80',trackAttempt:true};
  await expect(directVoucherPrint({...share,codes:Array(13).fill('x')},{agentId:root}),400);
  await expect(directVoucherPrint(share,{agentId:root+'other'}),409);
  const pdf=await (await expect(directVoucherPrint(share,{agentId:root}),200)).json();
  assert.equal(pdf.sharePrepared,true);
  assert.ok(pdf.attemptId.startsWith('share_'));
  assert.equal(await finishAgentPrint(root,pdf.attemptId,'CONFIRMED'),false);
  assert.equal((await db.hotspotVoucher.findUniqueOrThrow({where:{id:codes[0]}})).agentPrintCount,1);
  assert.ok(printed.agentPrintedAt);
  assert.equal(await db.agentSale.count({where:{agentId:root}}),0);
  assert.equal((await db.agent.findUniqueOrThrow({where:{id:root}})).balance,0);
  assert.ok(rendered.parts[0].includes(codes[0]));
  console.log('PASS: stock handoff revalidates versions and scope. Thermal selection is per card.');
  await expect(directVoucherPrint({...textPayload,voucherIds:['old']},{agentId:root}),409);
  await expect(directVoucherPrint(textPayload,{agentId:root+'other'}),409);
  await expect(directVoucherPrint({...textPayload,output:'html',templateId:root},{agentId:root}),200);
  const paperless = await create({format:'csv',codes:[codes[0]]});
  const all = await (await expect(get(paperless.id,'download=all-csv'),200)).text();
  assert.ok(all.includes(codes[0]) && all.includes('"200"'));
  assert.equal((await detail(paperless.id)).completedChunks,1);
  console.log('PASS M14: thermal admin/agent text and HTML use live owner and voucher ID. Cross-agent access and stale IDs denied. CSV reports the issue price.');
  assert.equal(output.printRun.part,1);
  assert.equal(output.printRun.copy,1);
  await expect(get(id, 'chunk=0'),409);
  await expect(patch(id,'confirm',0,firstId),409);
  await expect(patch(id,'opened',0,firstId),200);
  assert.equal((await detail(id)).completedChunks,0);
  await expect(patch(id,'confirm',0,firstId),200);
  await expect(patch(id,'confirm',0,firstId),200);
  const firstReceipt = (await detail(id)).chunks[0];
  assert.equal(firstReceipt.status, 'confirmed');
  assert.equal(firstReceipt.copies.length,1);
  await expect(patch(id,'cancel'),200);
  await expect(patch(id,'retry'),200);
  assert.equal((await detail(id)).completedChunks,1);
  const csv = await create({format:'csv'});
  const isolated = await create({codes:[last],voucherIds:[last]});
  assert.equal(isolated.totalVouchers,1);
  await expect(make({codes:[last],voucherIds:['old-id']}),409);
  await expect(make({codes:[]}),400);
  await expect(make({status:'ACTIVE'}),400);
  await expect(make({search:'not-present'}),400);
  const other = await create({chunkSize:500});
  const second = await (await expect(get(other.id,'chunk=1'),200)).json();
  assert.equal(second.printRun.part,2);
  assert.equal(second.printRun.startOffset,500);
  assert.ok(second.html.includes(root+'-0501') && second.html.includes(last));
  await set(last,{status:'ACTIVE',firstLoginAt:new Date()});
  await expect(get(id,'chunk=1'),409);
  await expect(get(id,'download=all-csv'),409);
  await expect(get(csv.id,'download=all-csv'),409);
  await expect(get(csv.id,'chunk=1'),409);
  await expect(patch(other.id,'opened',1,(await detail(other.id)).chunks[1].attemptId),409);
  await expect(direct.POST({json:async()=>({codes:[last],templateId:root})}),409);
  const stopped = await detail(id);
  assert.equal(stopped.completedChunks,1);
  assert.equal(stopped.failedChunks,1);
  assert.deepEqual(stopped.chunks[0],firstReceipt);
  assert.equal((await detail(csv.id)).completedChunks,0);
  assert.equal((await create({})).totalVouchers,500);
  await expect(patch(id,'retry'),200);
  await expect(get(id,'chunk=1'),409);
  assert.deepEqual((await detail(id)).chunks[0],firstReceipt);
  console.log('PASS M14: 501 = 500 + 1. Card 501 activated after preparation blocked HTML, direct output, CSV, unified CSV, preview and retry. Part 1 remained confirmed once.');
  assert.equal((await detail(id)).chunks[1].status,'failed');
  await set(last,{status:'WAITING',firstLoginAt:null});
  await expect(get(id,'chunk=1'),409);
  await set(last,{id:root+'reissued'});
  await expect(get(isolated.id,'chunk=0'),409);
  await expect(make({codes:[last],voucherIds:[last]}),409);
  const disabled = await create({codes:[last]});
  await db.radcheck.create({data:{username:last,attribute:'Auth-Type',op:':=',value:'Reject'}});
  await expect(get(disabled.id,'chunk=0'),409);
  console.log('PASS M14: original issue price 200 after tariff changed to 400. Part 2 serial 0501. Restored status, reused code, mismatched ID and disabled stock rejected.');
  const reply = await expect(get(id,'chunk=0&reprintOf='+firstId),200);
  const again = await reply.json();
  assert.equal(again.printRun.copy,2);
  assert.ok(again.html.includes('النسخة 2'));
  assert.equal(again.count,500);
  assert.ok(again.html.includes(root+'-0001-R2'));
  const secondId = reply.headers.get('X-Print-Attempt');
  assert.notEqual(firstId,secondId);
  await expect(get(id,'chunk=0&reprintOf='+firstId),409);
  await expect(patch(id,'confirm',0,firstId),409);
  await expect(patch(id,'opened',0,secondId),200);
  await expect(patch(id,'confirm',0,secondId),200);
  const final = await detail(id);
  assert.equal(final.completedChunks,1);
  assert.equal(final.chunks[0].copies.length,2);
  assert.ok(final.chunks[0].copies.every(e => e.confirmedBy === root));
  assert.deepEqual(final.chunks[0].copies[0],firstReceipt.copies[0]);
  assert.equal(await db.hotspotVoucher.count({where:{profileId:root}}),501);
  console.log('PASS M14: explicit reprint v2 recorded separately. Stale confirmations rejected. No extra vouchers or duplicate completed parts.');
}
main().catch(error=>{ console.error(error); process.exitCode=1; }).finally(async()=>{
  await db.radcheck.deleteMany({where:{username:root+'0501'}});
  await db.hotspotVoucher.deleteMany({where:{profileId:root}});
  await db.hotspotProfile.deleteMany({where:{id:root}});
  await db.voucherTemplate.deleteMany({where:{id:root}});
  await db.activityLog.deleteMany({where:{userId:root,action:'AGENT_PRINT_ATTEMPT'}});
  await db.agent.deleteMany({where:{id:{in:[root,root+'other']}}});
  await db.router.deleteMany({where:{id:root}});
  await db.$disconnect();
  fs.rmSync(dir,{recursive:true,force:true});
});
