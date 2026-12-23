// Run in backend/ with node --conditions=react-server --import tsx --test tests/voucher-issue.lab.cjs
// Uses the real service, Prisma and MariaDB. No router, customer data or external provider.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {PrismaClient} = require('@prisma/client');
const rng = require('node:crypto');

test('M07 | resumable 2 × 2,000 numeric vouchers with collisions and lost acknowledgements', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_issue');
  assert.equal(url.search, '');
  const db = new PrismaClient();
  const id = 'issue'+crypto.randomUUID().slice(0,8);
  const batchCode = id+'-batch';
  const largeBatch = 'BATCH-' + rng.randomBytes(12).toString('hex');
  const session = {user:{id, username:id, role:'ADMIN'}};
  let interrupt = false;
  const client = db.$extends({query:{$allModels:{async $allOperations({model,operation,args,query}) {
    const result = await query(args);
    if (interrupt && model === 'voucherIssueBatch' && operation === 'update') throw Error('SIMULATED_POWER_LOSS');
    return result;
  }}}});
  globalThis.prisma = client;
  const {generateVouchers} = require('../src/server/services/hotspot.service.ts');
  const {issueVoucherRequest} = require('../src/server/services/voucher-issue-request.ts');
  const {importVoucherCsv} = require('../src/server/services/radius/voucher-import.ts');
  const base = {batchCode, profileId:id, quantity:2000, totalQuantity:4000, codeLength:6, codeType:'numeric'};
  const run = (part, extra={}) => generateVouchers({...base,part,...extra},session);
  const batch = () => db.voucherIssueBatch.findUniqueOrThrow({where:{batchCode}});
  const groupPrefix = 'hotspot-'+id+'-';
  const stock = () => db.hotspotVoucher.findMany({where:{profileId:id},select:{id:true,code:true,snapshotSellingPrice:true}});
  // Controlled six-digit collisions then continue with the real production RNG.
  const random = rng.randomInt;
  let digits = '';
  t.mock.method(rng,'randomInt',function(limit,...args){
    if (limit !== 9 || !digits) return random(limit,...args);
    const digit = Number(digits[0]) - 1;
    digits = digits.slice(1);
    return digit;
  });
  const historic = '987654';
  const reserved = '123456';
  const landmark = '234567';
  const blocked = [historic,reserved,landmark];
  let touchedArchive = false;
  try {
    assert.equal(await db.hotspotVoucher.count({where:{code:{in:blocked}}}),0,'use a clean issue lab');
    await db.hotspotProfile.create({data:{id,name:id,costPrice:150,sellingPrice:200,resellerFee:50,speed:'1M/2M',validityUnit:'DAYS',validityValue:7}});
    await db.radacctUsageArchive.create({data:{username:historic}});
    touchedArchive = true;
    await assert.rejects(run(2),{code:'VALIDATION'});
    await assert.rejects(run(1,{prefix:'1234'}),{code:'VALIDATION'});
    await assert.rejects(run(1,{quantity:1999}),{code:'VALIDATION'});
    await assert.rejects(run(1,{totalQuantity:25001}),{code:'VALIDATION'});
    assert.equal(await db.voucherIssueBatch.count({where:{batchCode}}),0);
    digits = reserved+reserved+historic;
    const first = await run(1);
    assert.equal(digits,'');
    assert.equal(first.issued,2000);
    assert.equal(first.remaining,2000);
    const firstStock = await stock();
    assert.equal(firstStock.length,2000);
    assert.equal(firstStock.filter(r=>r.code===reserved).length,1);
    assert.equal(firstStock.some(r=>r.code===historic),false);
    const firstState = await batch();
    const recovered = await run(1); // lost HTTP response; re-send the same part
    assert.equal(recovered.replayed,true);
    assert.equal(recovered.issued,2000);
    assert.deepEqual(await batch(),firstState);
    await assert.rejects(run(2,{codeLength:7}),{code:'VALIDATION'});
    await assert.rejects(generateVouchers({...base,part:1},{user:{id:'another'}}),{code:'VALIDATION'});
    await db.hotspotProfile.update({where:{id},data:{sellingPrice:300}});
    await assert.rejects(run(2),{code:'VALIDATION'});
    assert.equal((await run(1)).replayed,true);
    await db.hotspotProfile.update({where:{id},data:{sellingPrice:200}});
    interrupt = true;
    await assert.rejects(run(2),/SIMULATED_POWER_LOSS/);
    interrupt = false;
    assert.deepEqual(await batch(),firstState);
    assert.equal((await stock()).length,2000);
    assert.equal(await db.radgroupreply.count({where:{groupname:{startsWith:groupPrefix}}}),6000);
    digits = reserved+landmark+landmark+historic;
    const pair = await Promise.all([run(2),run(2)]);
    assert.deepEqual(pair.map(r=>r.replayed).sort(),[false,true]);
    assert.ok(pair.every(r=>r.issued===4000 && r.remaining===0 && r.count===2000));
    assert.equal(digits,'');
    assert.equal((await run(1)).issued,4000);
    assert.equal((await run(2)).replayed,true);
    const finished = await batch();
    assert.deepEqual(finished.parts.map(p=>[p.number,p.count]),[[1,2000],[2,2000]]);
    await db.hotspotProfile.update({where:{id},data:{sellingPrice:999}});
    const all = await stock();
    const names = all.map(v=>v.code);
    const ids = new Set(all.map(v=>v.id));
    assert.equal(names.length,4000);
    assert.equal(new Set(names).size,4000);
    assert.ok(firstStock.every(v=>ids.has(v.id)));
    assert.ok(names.every(n=>/^[1-9]{6}$/.test(n)));
    assert.ok(names.includes(landmark) && !names.includes(historic));
    assert.ok(all.every(v=>v.snapshotSellingPrice===200));
    const checks = await db.radcheck.findMany({where:{username:{in:names}}});
    assert.equal(checks.length,4000);
    assert.equal(new Set(checks.map(r=>r.username)).size,4000);
    assert.ok(checks.every(r=>r.attribute==='Cleartext-Password' && r.value===r.username));
    const groups = await db.radusergroup.findMany({where:{username:{in:names}}});
    assert.equal(groups.length,4000);
    assert.equal(new Set(groups.map(r=>r.username)).size,4000);
    assert.ok(groups.every(r=>r.groupname===groupPrefix+r.username));
    const replies = await db.radgroupreply.findMany({where:{groupname:{startsWith:groupPrefix}}});
    assert.equal(replies.length,12000);
    const policies = new Set(replies.map(r=>[r.groupname,r.attribute,r.value].join('|')));
    assert.ok(groups.every(g=>['Mikrotik-Group|HADRAMOUT','Mikrotik-Rate-Limit|1M/2M','Session-Timeout|604800'].every(v=>policies.has(g.groupname+'|'+v))));
    assert.equal(await db.activityLog.count({where:{userId:id,action:'GENERATE_VOUCHERS'}}),2);
    const attemptedImport = await importVoucherCsv(db, async()=>({success:true}), 'code\n'+id, {profileId:id,batchCode,routerId:null});
    assert.equal(attemptedImport.failed,1);
    assert.equal((await stock()).length,4000);
    console.log('PASS: controlled intra-part, prior-part and archive collisions; rollback after RADIUS; concurrent retry; 4,000 distinct 6-digit cards; radcheck 4,000 / radusergroup 4,000 / radgroupreply 12,000; both price snapshots 200 after change to 999.');
    const post = (body,requireParts=true)=>issueVoucherRequest(new Request('http://localhost/api/hotspot/voucher/issue/part',
      {method:'POST',body:JSON.stringify(body)}),session,requireParts);
    const mobile = {profileId:id,batchCode:id+'-mobile',quantity:3,voucherType:'username-only'};
    const numbered = {...mobile,part:1,totalQuantity:3};
    await db.adminUser.create({data:{id,username:id,name:id,role:'SUPER_ADMIN',password:'lab-only-invalid-hash',isActive:false}});
    assert.equal((await post(mobile)).status,400);
    assert.equal((await post(numbered)).status,403);
    await db.adminUser.update({where:{id},data:{isActive:true}});
    assert.equal((await post(numbered)).status,400);
    numbered.allRadius = true;
    const issued = await post(numbered);
    assert.equal(issued.status,201);
    assert.equal((await issued.json()).issued,3);
    const replay = await post(numbered);
    assert.equal(replay.status,200);
    assert.equal((await replay.json()).replayed,true);
    const single = {...mobile,allRadius:true,batchCode:id+'-single'};
    assert.equal((await post(single,false)).status,201);
    assert.equal((await post(single,false)).status,409);
    assert.equal((await stock()).length,4006);
    console.log('PASS: admin request validation, inactive operator, numbered mobile retry, legacy conflict and no excess stock.');

    if (process.env.V24_LARGE_ISSUE === 'yes') {
      const started = Date.now();
      for (let part=1;part<=13;part++) {
        const result = await post({...base,allRadius:true,batchCode:largeBatch,part,totalQuantity:25000,quantity:part===13?1000:2000});
        assert.equal(result.status,201);
        assert.equal((await result.json()).issued,Math.min(25000,part*2000));
      }
      const largeStock = await db.hotspotVoucher.findMany({where:{batchCode:largeBatch},select:{code:true}});
      assert.equal(largeStock.length,25000);
      assert.equal(new Set(largeStock.map(r=>r.code)).size,25000);
      const largeNames = largeStock.map(r=>r.code);
      assert.equal(await db.radcheck.count({where:{username:{in:largeNames}}}),25000);
      assert.equal(await db.radusergroup.count({where:{username:{in:largeNames}}}),25000);
      assert.equal(await db.radgroupreply.count({where:{groupname:{in:largeNames.map(n=>groupPrefix+n)}}}),75000);
      console.log('PASS: 25,000 additional random 6-digit cards in 13 parts, 25,000 checks, 25,000 groups, 75,000 replies. Lab issuance and counts took '+(Date.now()-started)+' ms.');
      const { createBatchPdf } = require('../src/server/services/voucher-batch-pdf.ts');
      const image = await require('sharp')({create:{width:180,height:80,channels:3,background:'#eeeeff'}}).png().toBuffer();
      const item = { id:'code', field:'username', text:'', x:5, y:7, width:50, height:12, color:'#103355', align:'center', fontPt:14, bold:true };
      const visualConfig = {size:{width:60,height:30},fit:'cover',mode:'same',items:[item],a4:{columns:3,rows:7,gapMm:3,marginMm:6}};
      await db.voucherTemplate.create({data:{id,name:id,htmlTemplate:'test',visualConfig,backgroundImage:'data:image/png;base64,' + image.toString('base64')}});
      const pdfStart = Date.now();
      const pdf = await createBatchPdf({isGlobal:true,isDenied:false,allowedRouterIds:null,userId:id},
        {batchCode:largeBatch,profileId:id,totalQuantity:25000,templateId:id});
      const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g).length;
      assert.equal(pages, Math.ceil(25000/21));
      console.log('PASS: image batch PDF', pages, 'pages', pdf.length, 'bytes', Date.now()-pdfStart,'ms');
    }
  } finally {
    const names = (await stock()).map(v=>v.code);
    await db.radgroupreply.deleteMany({where:{groupname:{startsWith:groupPrefix}}});
    await db.radusergroup.deleteMany({where:{username:{in:names}}});
    await db.radcheck.deleteMany({where:{username:{in:names}}});
    await db.hotspotVoucher.deleteMany({where:{profileId:id}});
    await db.voucherIssueBatch.deleteMany({where:{batchCode:{in:[batchCode,id+'-mobile',id+'-single',largeBatch]}}});
    await db.voucherTemplate.deleteMany({where:{id}});
    await db.adminUser.deleteMany({where:{id}});
    await db.hotspotProfile.deleteMany({where:{id}});
    if (touchedArchive) await db.radacctUsageArchive.deleteMany({where:{username:historic}});
    await db.activityLog.deleteMany({where:{userId:id}});
    await db.$disconnect();
  }
});
