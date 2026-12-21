// Real MariaDB and RADIUS authorization hook. Only identity providers are fixtures.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

test('import stock into one RADIUS profile', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL);
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase_voucher_import');
  assert.equal(url.search + url.hash, '');
  process.env.NEXTAUTH_SECRET = randomUUID();
  const db = new (require('@prisma/client').PrismaClient)();
  let interrupt = false;
  globalThis.prisma = db.$extends({ query: { activityLog: { async create({ query, args }) {
    if (interrupt) throw new Error('test interrupted before commit');
    return query(args);
  } } } });
  t.after(() => db.$disconnect());
  const id = randomUUID().slice(0,8), profileId = id, routerId = id;
  const scope = { userId: id, role:'ADMIN', username:id, allowedRouterIds:[id], isGlobal:false, isDenied:false };
  let granted = true;
  function fixture(name, exports) {
    const path = require.resolve(name);
    require.cache[path] = { id:path, filename:path, loaded:true, exports };
  }
  fixture('@/server/middleware/api-auth', {
    requirePermission: async key => granted && key === 'vouchers.generate'
      ? {authorized:true,userId:id,session:{user:{id}}} : {authorized:false,response:new Response(null,{status:403})},
    checkPermission: async () => ({authorized:true}),
  });
  fixture('@/server/auth/resolve-operator-scope',{ resolveSessionOperatorScope: async () => scope });
  const { POST } = require('@/app/api/hotspot/voucher/import/route');
  t.after(() => require('@/server/middleware/rate-limit').disconnectRateLimitStore());
  const { POST: authorize } = require('@/app/api/radius/authorize/route');
  const { importStock } = require('@/server/services/radius/import-stock');
  const { readVoucherFile } = require('@/server/services/radius/voucher-file');
  const ip = '10.' + [0,2,4].map(start => parseInt(id.slice(start,start+2),16)).join('.');
  const make = username => id + username;
  const code = make('001');
  const data = 'username,password,status,profile\n' + code + ',secret7,used,old\n' +
    make('002') + ',,new,other\n' + make('002') + ',,new,other\n' + make('003') + ',,active,other';
  const send = async (values = {}, file = false) => {
    const form = new FormData();
    const obj = {profileId,routerId,action:'preview',...values};
    for (const [field,value] of Object.entries(obj)) form.set(field,value);
    if (file) form.set('file',file === true ? new File([data],'cards.csv') : file);
    return POST(new Request('http://127.0.0.1/api/hotspot/voucher/import', {
      method:'POST',body:file ? form : JSON.stringify({text:data,...obj}),
      headers:file ? {} : {'content-type':'application/json'},
    }));
  };
  const verify = async username => (await authorize(new Request('http://127.0.0.1/api/radius', {
    method:'POST',body:JSON.stringify({username,nasIp:ip}),
  }))).json();
  const stock = () => db.hotspotVoucher.findMany({where:{profileId},orderBy:{code:'asc'}});
  await db.router.create({data:{id,name:id,shortname:id,ipAddress:ip,nasname:ip,secret:randomUUID()}});
  await db.hotspotProfile.create({data:{
    id,name:id,speed:'8M/4M',usageQuota:1234567n,usageDuration:1,usageDurationUnit:'HOURS',
    validityValue:2,validityUnit:'DAYS',sellingPrice:50,costPrice:25,
  }});
  await db.radcheck.create({data:{username:make('003'),attribute:'Cleartext-Password',value:'existing'}});
  const seal = ({snapshot,batchCode}) => ({action:'commit',batchCode,snapshot});

  await t.test('require permission, router scope, current profile and signed preview',async()=>{
    granted = false;
    assert.equal((await send({},true)).status,403);
    granted = true;
    assert.equal((await send({routerId:'outside'})).status,403);
    assert.equal((await send({action:'commit'})).status,400);
    const preview = await (await send({},true)).json();
    assert.deepEqual([preview.total,preview.repeated,preview.occupied,preview.count],[4,1,1,2]);
    assert.ok(!JSON.stringify(preview).includes('secret7'));
    assert.equal((await send({...seal(preview),text:data.replace('secret7','changed')})).status,400);
    await db.hotspotProfile.update({where:{id},data:{sellingPrice:55}});
    assert.equal((await send(seal(preview))).status,400);
    await db.router.update({where:{id},data:{authMode:'local'}});
    assert.equal((await send()).status,400);
    await db.router.update({where:{id},data:{authMode:'radius'}});
    assert.equal((await stock()).length,0);
  });

  await t.test('rollback, lost response and full quota for mixed external states',async()=>{
    const preview = await (await send()).json();
    interrupt = true;
    assert.equal((await send(seal(preview))).status,500);
    interrupt = false;
    assert.equal((await stock()).length,0);
    assert.equal(await db.radcheck.count({where:{username:code}}),0);
    assert.equal(await db.voucherIssueBatch.count({where:{batchCode:preview.batchCode}}),0);
    const saved = await (await send(seal(preview),true)).json();
    assert.equal(saved.count,2);
    assert.equal(saved.saved,true);
    assert.equal((await (await send(seal(preview))).json()).replayed,true);
    const vouchers = await stock();
    assert.equal(vouchers.length,2);
    for (const card of vouchers) {
      assert.equal(card.snapshotSellingPrice,55);
      assert.equal(card.routerId,id);
      assert.equal(card.status,'WAITING');
      assert.equal(card.firstLoginAt,null);
      const answer = await verify(card.code);
      assert.equal(answer['reply:Mikrotik-Total-Limit'],'1234567');
      assert.equal(answer['reply:Session-Timeout'],'3600');
      assert.equal(answer['reply:Mikrotik-Rate-Limit'],'8M/4M');
      assert.equal(answer['control:Cleartext-Password'],card.code === code ? 'secret7' : card.code);
    }
    assert.equal((await db.radcheck.findFirst({where:{username:make('003')}})).value,'existing');
    const logs = await db.activityLog.findMany({where:{userId:id,action:'IMPORT_VOUCHERS'}});
    assert.equal(logs.length,1);
    assert.ok(!JSON.stringify(logs).includes('secret7'));
    assert.equal((await (await send()).json()).count,0);
  });

  await t.test('concurrent preview confirmations cannot issue twice', async () => {
    const source = await readVoucherFile('data.txt',Buffer.from(make('other')),'username_only');
    const requests = [1,2].map(()=>({profileId,routerId,action:'preview',batchCode:'IMPORT-'+randomUUID()}));
    const previews = await Promise.all(requests.map(r=>importStock(scope,r,source)));
    const results = await Promise.allSettled(requests.map((r,i)=>importStock(scope,{...r,...seal(previews[i])},source)));
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal((await verify(make('other')))['control:Auth-Type'],'Accept');
    assert.equal((await stock()).length,3);
  });

  await t.test('real XLSX and PDF uploads reach the RADIUS authorization hook', async () => {
    const ExcelJS = require('exceljs');
    const PDFDocument = require('pdfkit');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('كروت');
    sheet.addRow(['رقم الكرت','كلمة المرور','الحالة']);
    sheet.addRow([make('sheet'), 'x07', 'مستخدم']);
    const doc = new PDFDocument();
    const pdf = require('node:stream/consumers').buffer(doc);
    doc.text('User: ' + make('pdf') + ' Password: y08');
    doc.end();
    for (const [file, suffix, expected] of [
      [new File([await workbook.xlsx.writeBuffer()], 'cards.xlsx'), 'sheet', 'x07'],
      [new File([await pdf], 'cards.pdf'), 'pdf', 'y08'],
    ]) {
      const review = await (await send({batchCode:make(suffix)}, file)).json();
      assert.equal(review.count,1);
      assert.equal(review.saved,false);
      assert.equal(review.batchCode,make(suffix));
      assert.equal((await (await send(seal(review),file)).json()).saved,true);
      assert.equal((await verify(make(suffix)))['control:Cleartext-Password'],expected);
    }
  });

  await t.test('bounded batch of 2000', async () => {
    const text = Array.from({length:2000},(_,i)=>make('bulk'+i)).join('\n');
    const start = Date.now();
    const preview = await (await send({text})).json();
    const result = await (await send({...seal(preview),text})).json();
    assert.equal(result.count,2000);
    assert.equal(await db.hotspotVoucher.count({where:{batchCode:result.batchCode}}),2000);
    t.diagnostic('2000 codes preview and commit in ' + (Date.now()-start) + 'ms');
  });
});
