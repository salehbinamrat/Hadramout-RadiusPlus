// Run with node --conditions=react-server --import tsx tests/voucher-pdf.lab.cjs in backend.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const sharp = require('sharp');
const { PrismaClient } = require('@prisma/client');

test('Image PDF, credentials, eligibility and permanent code reservation', async () => {
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_print');
  const db = globalThis.prisma = new PrismaClient();
  const { generateVouchers } = require('../src/server/services/hotspot.service.ts');
  const { createBatchPdf } = require('../src/server/services/voucher-batch-pdf.ts');
  const { syncVoucherToRadius } = require('../src/server/services/radius/hotspot-sync.service.ts');
  const { importVoucherCsv } = require('../src/server/services/radius/voucher-import.ts');
  const { codeDigest, reserveFreeCodes } = require('../src/server/services/voucher-issue.ts');
  const id = 'pdf' + crypto.randomUUID().slice(0,8);
  const scope = { isGlobal: true, isDenied: false, allowedRouterIds: null, userId: id };
  const batchCode = 'BATCH-' + crypto.randomUUID().replaceAll('-','').slice(0,24);
  const request = { profileId:id, batchCode, totalQuantity:7 };
  const image = await sharp({ create: { width:320,height:160,channels:3,background:'#deefff' } }).png().toBuffer();
  const items = ['username','password','profile','price','qr'].map((field,n) => ({
    id: field, field, x: n===4?42:2, y:n===4?4:1+n*6, width:n===4?16:38, height:n===4?16:6,
    fontPt:10, color:'#112233', bold:true, align:'center', text:''
  }));
  const visualConfig = {size:{width:60,height:26},mode:'different',fit:'cover',items,a4:{columns:3,rows:2,gapMm:2,marginMm:5}};
  let codes = [];
  try {
    await db.voucherTemplate.create({data:{id,name:id,htmlTemplate:'test',backgroundImage:'data:image/png;base64,' + image.toString('base64'),visualConfig}});
    await db.hotspotProfile.create({data:{id,name:'باقة '+id,costPrice:150,sellingPrice:200,resellerFee:50,speed:'1M/2M',validityUnit:'DAYS',validityValue:7,voucherTemplateId:id}});
    await generateVouchers({...request,quantity:7,part:1,voucherType:'different',codeLength:10,codeType:'numeric'}, { user:{id,username:id,role:'ADMIN'} });
    const stock = await db.hotspotVoucher.findMany({where:{batchCode}});
    codes = stock.map(v=>v.code);
    assert.equal(new Set(codes).size,7);
    assert.ok(stock.every(v=>v.password && v.password!==v.code));
    await db.hotspotProfile.update({where:{id},data:{sellingPrice:999}});
    const pdf = await createBatchPdf(scope,request);
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    assert.equal(pdf.toString('latin1').match(/\/Type \/Page\b/g).length,2);
    await assert.rejects(createBatchPdf(scope,request),{code:'CONFLICT'});
    request.reprint = true;
    await db.voucherTemplate.update({where:{id},data:{isActive:false}});
    assert.ok((await createBatchPdf(scope,{...request,templateId:'@original'})).length>1000);
    await db.voucherTemplate.update({where:{id},data:{isActive:true}});
    await assert.rejects(createBatchPdf(scope,{...request,totalQuantity:6}),{code:'CONFLICT'});
    await assert.rejects(createBatchPdf({...scope,isGlobal:false,allowedRouterIds:['outside']},request));
    await assert.rejects(createBatchPdf(scope,{...request,templateId:'missing'}),{code:'VALIDATION'});
    await db.hotspotProfile.update({where:{id},data:{voucherTemplateId:null}});
    assert.ok((await createBatchPdf(scope,{...request,templateId:id})).length > 1000);
    await db.radcheck.create({data:{username:codes[0],attribute:'Auth-Type',op:':=',value:'Reject'}});
    await assert.rejects(syncVoucherToRadius(stock[0].id));
    await assert.rejects(createBatchPdf(scope,request),{code:'CONFLICT'});
    await db.hotspotVoucher.deleteMany({where:{profileId:id}});
    await db.radcheck.deleteMany({where:{username:{in:codes}}});
    await db.radusergroup.deleteMany({where:{username:{in:codes}}});
    await db.radgroupreply.deleteMany({where:{groupname:{in:codes.map(code=>'hotspot-'+id+'-'+code)}}});
    const before = await db.voucherCodeHistory.count({where:{digest:{in:codes.map(codeDigest)}}});
    assert.equal(before,7);
    const result = await importVoucherCsv(db,async()=>({success:true}),'code\n'+codes[0],{batchCode:id,profileId:id,routerId:null});
    assert.equal(result.success,0);
    await assert.rejects(db.$transaction(tx=>reserveFreeCodes(tx,new Map(),1,'hotspot-',()=>codes[0])),{code:'VALIDATION'});
  } finally {
    await db.radcheck.deleteMany({where:{username:{in:codes}}});
    await db.radusergroup.deleteMany({where:{username:{in:codes}}});
    await db.radgroupreply.deleteMany({where:{groupname:{in:codes.map(code=>'hotspot-'+id+'-'+code)}}});
    await db.hotspotVoucher.deleteMany({where:{profileId:id}});
    await db.voucherIssueBatch.deleteMany({where:{batchCode}});
    await db.hotspotProfile.deleteMany({where:{id}});
    await db.voucherTemplate.deleteMany({where:{id}});
    await db.activityLog.deleteMany({where:{userId:id}});
    await db.$disconnect();
  }
});
