// Run with node --conditions=react-server --import tsx tests/v24-print-live.cjs
// after v24-mariadb-live.ts. A disposable local database is mandatory.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {prisma}=require('../src/server/db/client.ts');
const {printVoucherHtml}=require('../src/server/services/voucher-print.service.ts');
const sharp=require('sharp');
const QRCode=require('qrcode');
async function main(){
  const url=new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB,'yes');
  assert.ok(url.hostname==='127.0.0.1' && ['/hadratest','/v24_test'].includes(url.pathname));
  const sample=await prisma.hotspotVoucher.findFirstOrThrow({where:{code:{startsWith:'v24_'},snapshotSellingPrice:500,agentId:{not:null},voucherType:'same',firstLoginAt:new Date('2026-12-01T21:00:00Z')}});
  const id=crypto.randomUUID();
  const mode=process.env.V24_PRINT_MODE || 'same';
  assert.ok(['same','different','username_only'].includes(mode));
  const code='print_'+id.slice(0,8);
  const password=mode==='different' ? 'p_'+id.slice(-8) : null;
  const raster=await sharp({create:{width:320,height:160,channels:3,background:'#f6edf0'}}).png().toBuffer();
  const backgroundImage='data:image/png;base64,'+raster.toString('base64');
  const htmlTemplate='<div class="hr-voucher-card" style="position:relative;width:48mm;height:30mm;background:white;color:#580018;font-size:10pt"><img src="{{backgroundImage}}" style="object-fit:cover"/><div style="position:relative">حضرموت راديوس · {{price}} ر.ي<br><b dir="ltr">{{username}}</b><div style="width:16mm;height:16mm">{{qr}}</div></div></div>';
  await prisma.voucherTemplate.create({data:{id,name:'اختبار الطباعة',isActive:true,htmlTemplate,backgroundImage,visualConfig:{a4:{columns:3,marginMm:6,gapMm:2}}}});
  try {
    const v=mode==='same'?sample:await prisma.hotspotVoucher.create({data:{
      id,code,profileId:sample.profileId,agentId:sample.agentId,routerId:sample.routerId,
      voucherType:mode,password,snapshotSellingPrice:500}});
    const payload=mode==='username_only'?v.code:v.code+':'+(password||v.code);
    const expectedQr=await QRCode.toDataURL(payload,{width:240,margin:2,errorCorrectionLevel:'M'});
    const body={codes:[v.code],templateId:id};
    const denied=await printVoucherHtml(body,id);
    assert.notEqual(denied.status,200);
    for (const paper of ['a4','58','80']){
      const response=await printVoucherHtml({...body,paper},v.agentId);
      assert.equal(response.status,200);
      const {html,count}=await response.json();
      assert.equal(count,1);
      for (const item of ['alt="QR" style="display:block;',expectedQr,backgroundImage,'dir="rtl"','data:font/ttf;base64,','500 ر.ي']) assert.ok(html.includes(item),item.slice(0,18));
      assert.ok(!html.includes('{{qr}}'));
      if (process.env.V24_PRINT_DIR) await fs.writeFile(path.join(process.env.V24_PRINT_DIR,paper+'.html'),html,{mode:0o600});
      console.log('Verified',paper,'bytes',Buffer.byteLength(html),'RTL, embedded font, saved raster, local QR, original price.');
    }
  } finally {
    if(mode!=='same') await prisma.hotspotVoucher.deleteMany({where:{id,code}});
    await prisma.voucherTemplate.delete({where:{id}});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect());
