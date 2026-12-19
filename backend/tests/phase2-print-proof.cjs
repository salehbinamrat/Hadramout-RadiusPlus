// Run in backend/ with a local, isolated phase2_qa MariaDB and a fresh output folder.
// This demo template is for print proofing only. No RADIUS records are created.
const { strict: assert } = require('node:assert');
const { writeFile, mkdir } = require('node:fs/promises');
const { join } = require('node:path');
const qr = require('qrcode');
const { prisma: db } = require('../src/server/db/client.ts');
const { printVoucherHtml } = require('../src/server/services/voucher-print.service.ts');

function sample(thermal) {
  const wine = thermal ? '#141414' : '#731936';
  const ink = thermal ? '#141414' : '#321825';
  const accent = thermal ? '#fff' : wine;
  const white = thermal ? '#000' : '#fff';
  return `<div class="hr-voucher-card" style="width:${thermal?52:62}mm;height:42mm;overflow:hidden;color:${ink};background:white;border:0.25mm solid ${wine};border-radius:2mm;line-height:1.3">
  <div style="background:${accent};color:${white};height:9mm;padding:0 2.8mm;display:flex;align-items:center;justify-content:space-between; border-bottom:0.22mm solid ${wine}">
    <b style="font-size:${thermal?9:10}pt">حضرموت راديوس</b>
    <b style="font-size:9pt">{{price}} ر.ي</b>
  </div>
  <div style="display:flex;align-items:center;justify-content:space-between;padding:0 2.7mm;height:24.5mm">
    <div>
      <div style="color:${wine};font-size:8pt">رقم الكرت</div>
      <b dir="ltr" style="display:block;font:700 ${thermal?12:14}pt monospace;letter-spacing:0.4pt;padding:0.9mm 0">{{username}}</b>
      <div style="font-size:7.5pt">{{profile}} · {{validity}}</div>
    </div>
    <div style="width:18mm;height:18mm;margin-left:0.7mm">{{qr}}</div>
  </div>
  <div style="margin-inline:2.8mm;height:8mm;border-top:0.22mm dashed ${wine};display:flex;align-items:center;justify-content:space-between;font-size:7.5pt;color:${wine}">
    <b>تجريبي فقط</b><span dir="ltr" style="font-family:monospace">{{serial}}</span>
  </div>
</div>`;
}
async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.host,'127.0.0.1:3306');
  assert.equal(url.pathname,'/phase2_qa');
  assert.equal(url.href,process.env.TEST_DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB,'yes');
  const out = process.env.V24_PRINT_DIR;
  assert.ok(out);
  await mkdir(out,{recursive:true});
  const root = 'proof-' + crypto.randomUUID();
  const codes = Array.from({length:18},(_,i)=>'T'+String(i+501).padStart(5,'0'));
  assert.equal(await db.hotspotVoucher.count(),0);
  const config={a4:{columns:3,marginMm:8,gapMm:4}};
  try {
    await db.voucherTemplate.create({data:{id:root,name:root,htmlTemplate:sample(false),isActive:true,visualConfig:config}});
    await db.hotspotProfile.create({data:{id:root,name:'يومية',sellingPrice:400,costPrice:150,validityUnit:'DAYS',validityValue:1,speed:'2M'}});
    await db.hotspotVoucher.createMany({data:codes.map(code=>({
      id:root+code,code,profileId:root,batchCode:'LAB',voucherType:'username_only',snapshotSellingPrice:200,
    }))});
    const matrices={};
    for(const paper of ['a4','58','80']) {
      if(paper!=='a4') await db.voucherTemplate.update({where:{id:root},data:{htmlTemplate:sample(true)}});
      const selection = paper==='a4' ? codes : [codes[0]];
      const meta = {jobId:'LAB',routerId:null,startOffset:500,part:2,totalParts:2,copy:1};
      const res=await printVoucherHtml({codes:selection,templateId:root,paper},undefined,undefined,meta);
      assert.equal(res.status,200);
      const {html,count,printRun}=await res.json();
      assert.deepEqual(printRun,meta);
      assert.equal(count,selection.length);
      assert.ok(!html.includes('400 ر.ي') && html.includes('200 ر.ي'));
      assert.ok(html.includes('data:font/ttf;base64,') && !html.includes('{{'));
      for(const [i,code] of selection.entries()){
        const opts = {width:240,margin:2,errorCorrectionLevel:'M'};
        assert.ok(html.includes(await qr.toDataURL(code,opts)));
        assert.ok(html.includes('LAB-0'+(i+501)));
        const {data,size}=qr.create(code,opts).modules;
        matrices[code]={size,bits:Array.from(data).join('')};
      }
      await writeFile(join(out,paper+'.html'),html);
      console.log('Verified',paper,count,'synthetic cards. Local QR, Cairo, price and serial match.');
    }
    await writeFile(join(out,'matrices.json'),JSON.stringify(matrices));
  } finally {
    await db.hotspotVoucher.deleteMany({where:{profileId:root}});
    await db.hotspotProfile.deleteMany({where:{id:root}});
    await db.voucherTemplate.deleteMany({where:{id:root}});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.$disconnect());
