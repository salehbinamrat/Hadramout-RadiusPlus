import assert from 'node:assert/strict';
import {test} from 'node:test';
import sharp from 'sharp';
import {readBoundedDesign,validateVoucherDesign} from '../src/lib/voucher-design-validation';
import {MAX_DESIGN_BYTES} from '../src/lib/voucher-design-file';

const design={version:1,name:'قالب تجريبي',size:{width:90,height:35},mode:'username-only',fit:'contain',items:[],background:null};
test('accept data-only design and real raster; reject invalid image bytes and dimensions',async()=>{
 assert.deepEqual(await validateVoucherDesign(design),{version:1,elementCount:0,image:null});
 const raster=await sharp({create:{width:180,height:70,channels:3,background:'#176e61'}}).png().toBuffer();
 const background={type:'image/png',base64:raster.toString('base64')};
 assert.deepEqual(await validateVoucherDesign({...design,background}),{version:1,elementCount:0,image:{width:180,height:70,type:'image/png'}});
 await assert.rejects(validateVoucherDesign({...design,background:{...background,base64:raster.subarray(0,8).toString('base64')}}));
 await assert.rejects(validateVoucherDesign({...design,background:{...background,type:'image/jpeg'}}));
 await assert.rejects(validateVoucherDesign({...design,background:{...background,url:'https://example.test'}}));
 await assert.rejects(validateVoucherDesign({...design,version:2}));
 const wide=await sharp({create:{width:8193,height:1,channels:3,background:'#ffffff'}}).png().toBuffer();
 await assert.rejects(validateVoucherDesign({...design,background:{type:'image/png',base64:wide.toString('base64')}}));
});
test('bounded request rejects invalid JSON and oversized stream without Content-Length',async()=>{
 const request=(body:string)=>new Request('http://localhost/',{method:'POST',body});
 assert.deepEqual(await readBoundedDesign(request(JSON.stringify(design))),design);
 await assert.rejects(readBoundedDesign(request('{')));
 await assert.rejects(readBoundedDesign(request(' '.repeat(MAX_DESIGN_BYTES+1))),{name:'RangeError',message:'size'});
});


import {parseTemplateSave, saveVoucherTemplate, voucherTemplateSaveFailure} from '../src/lib/voucher-template-save';
import type {PrismaClient} from '@prisma/client';

test('template save accepts Arabic name and package links, rejects oversized UTF-8 HTML and malformed input',()=>{
 const input={name:' ابو 3000 ',htmlTemplate:'<div>كرت</div>',visualConfig:{mode:'username-only'},backgroundImage:null,profileIds:['p1','p1'],isDefault:false};
 const parsed=parseTemplateSave(input,true);
 assert.equal(parsed.data.name,'ابو 3000');
 assert.deepEqual(parsed.ids,['p1']);
 assert.equal(parsed.data.backgroundImage,null);
 assert.throws(()=>parseTemplateSave({...input,htmlTemplate:'ا'.repeat(32768)},true),{code:'TEMPLATE_TOO_LARGE'});
 assert.throws(()=>parseTemplateSave({...input,profileIds:[123]},true),{code:'INVALID_TEMPLATE'});
 assert.throws(()=>parseTemplateSave({...input,name:'  '},true),{code:'INVALID_TEMPLATE'});
 assert.deepEqual(parseTemplateSave({isActive:false},false).data,{isActive:false});
});

test('template save reports known database causes without leaking raw errors',()=>{
 for(const [code,status,expected] of [['P2022',503,'TEMPLATE_SCHEMA_MISMATCH'],['P2021',503,'TEMPLATE_SCHEMA_MISMATCH'],['P2000',413,'TEMPLATE_TOO_LARGE'],['P2034',409,'TEMPLATE_CONFLICT'],['P2025',404,'TEMPLATE_NOT_FOUND']] as const){
  const result=voucherTemplateSaveFailure({code,message:'secret connection detail'});
  assert.equal(result.status,status);assert.equal(result.code,expected);
  assert.ok(!result.error.includes('secret'));
 }
});

test('save and package linking use the same transaction; a failed link rolls back creation and default changes',async()=>{
 let state={oldDefault:true,created:false,linked:false};
 let failLink=true;
 const db={
  async $transaction(callback:(tx:unknown)=>Promise<unknown>,options:unknown){
   assert.deepEqual(options,{isolationLevel:'Serializable'});
   const pending={...state};
   const tx={
    voucherTemplate:{
     updateMany:async()=>{pending.oldDefault=false;return {count:1};},
     create:async({data}: {data:{name:string}})=>{pending.created=true;assert.equal(data.name,'ابو 3000');return {id:'new'};},
     findUniqueOrThrow:async()=>({id:'new',name:'ابو 3000',profiles:[{id:'p1',name:'3000'}]}),
    },
    hotspotProfile:{
     count:async()=>1,
     updateMany:async()=>{if(failLink)throw new Error('fixture link failure');pending.linked=true;return {count:1};},
    },
   };
   const result=await callback(tx);
   state=pending;
   return result;
  },
 } as unknown as Pick<PrismaClient,'$transaction'>;
 const input={name:'ابو 3000',htmlTemplate:'<div>كرت</div>',isDefault:true,profileIds:['p1']};
 await assert.rejects(saveVoucherTemplate(db,input),/fixture link failure/);
 assert.deepEqual(state,{oldDefault:true,created:false,linked:false});
 failLink=false;
 const result=await saveVoucherTemplate(db,input);
 assert.equal(result.id,'new');
 assert.deepEqual(state,{oldDefault:false,created:true,linked:true});
});

import {fillVisualVoucher} from '../src/lib/voucher-print-policy';

test('backgroundImage LONGTEXT validation and {{backgroundImage}} print substitution',async()=>{
 const raster=await sharp({create:{width:64,height:64,channels:3,background:'#800020'}}).png().toBuffer();
 const validBg=`data:image/png;base64,${raster.toString('base64')}`;
 const parsed=parseTemplateSave({
  name:'قالب خلفية منفصلة',
  htmlTemplate:'<div class="hr-voucher-card"><img src="{{backgroundImage}}" /><span>{{username}}</span></div>',
  backgroundImage:validBg,
 },true);
 assert.equal(parsed.data.backgroundImage,validBg);
 assert.ok(Buffer.byteLength(parsed.data.htmlTemplate!, 'utf8') < 65535);
 assert.throws(()=>parseTemplateSave({name:'svg',htmlTemplate:'<div></div>',backgroundImage:'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='},true),{code:'INVALID_TEMPLATE'});
 assert.throws(()=>parseTemplateSave({name:'url',htmlTemplate:'<div></div>',backgroundImage:'https://evil.example/bg.png'},true),{code:'INVALID_TEMPLATE'});
 const rendered=fillVisualVoucher('<img src="{{backgroundImage}}" />{{username}}',{username:'U1'},'',validBg);
 assert.ok(rendered.includes(validBg));
 assert.ok(rendered.includes('U1'));
 const normalizedEmpty=parseTemplateSave({name:'مسح الخلفية',htmlTemplate:'<div></div>',backgroundImage:''},true);
 assert.equal(normalizedEmpty.data.backgroundImage,null);
 const stripped=fillVisualVoucher('<img src="{{backgroundImage}}" alt="" /><span>{{username}}</span>',{username:'U1'},'','data:image/svg+xml;base64,PHN2Zz4=');
 assert.equal(stripped,'<span>U1</span>');
});

import { buildVisualA4PrintStyle } from '../src/lib/voucher-print-policy';

test('template save rejects oversized raster dimensions at save time and maps MariaDB packet/FK/connection errors', async () => {
  const huge = await sharp({ create: { width: 5000, height: 100, channels: 3, background: '#800020' } }).png().toBuffer();
  const hugeBg = `data:image/png;base64,${huge.toString('base64')}`;
  assert.throws(
    () => parseTemplateSave({ name: 'خلفية ضخمة', htmlTemplate: '<div class="hr-voucher-card"></div>', backgroundImage: hugeBg }, true),
    { code: 'INVALID_TEMPLATE' },
  );
  assert.throws(
    () => parseTemplateSave({ name: 'شبكة غير صالحة', htmlTemplate: '<div></div>', visualConfig: { a4: { columns: 99, rows: 5, marginMm: 5, gapMm: 2 } } }, true),
    { code: 'INVALID_TEMPLATE' },
  );
  const pkt = voucherTemplateSaveFailure({ errno: 1153, message: 'Got a packet bigger than max_allowed_packet bytes' });
  assert.equal(pkt.status, 413);
  assert.equal(pkt.code, 'TEMPLATE_TOO_LARGE');
  assert.ok(!pkt.error.includes('Got a packet'));
  const fk = voucherTemplateSaveFailure({ code: 'P2003', message: 'secret fk detail' });
  assert.equal(fk.status, 400);
  assert.equal(fk.code, 'INVALID_PROFILES');
  assert.ok(!fk.error.includes('secret'));
  const down = voucherTemplateSaveFailure({ code: 'P1001', message: 'Can not reach database server at 10.0.0.5' });
  assert.equal(down.status, 503);
  assert.equal(down.code, 'TEMPLATE_DB_UNAVAILABLE');
  assert.ok(!down.error.includes('10.0.0.5'));
});

test('buildVisualA4PrintStyle honors visualConfig.a4 and data-* attributes while ignoring legacy templates', () => {
  const css = buildVisualA4PrintStyle(
    { a4: { columns: 4, rows: 8, marginMm: 7, gapMm: 2.5 } },
    '<div class="hr-voucher-card" data-cols="3" data-margin="6" data-gap="3"></div>',
  );
  assert.ok(css.includes('margin: 7mm'));
  assert.ok(css.includes('repeat(4, max-content)'));
  assert.ok(css.includes('gap: 2.5mm'));
  assert.equal(buildVisualA4PrintStyle(null, '<div class="voucher-card">legacy</div>'), '');
});


test('V23 D09: saveVoucherTemplate enforces optimistic concurrency via expectedUpdatedAt', async () => {
  assert.throws(
    () => parseTemplateSave({ name: 'قالب', htmlTemplate: '<div>x</div>', expectedUpdatedAt: 'invalid-date' }, false),
    (err: any) => err?.status === 400 && err?.code === 'INVALID_TEMPLATE'
  );

  const currentUpdatedAt = new Date('2026-12-18T10:00:00.000Z');
  const mockDb: any = {
    $transaction: async (fn: any) =>
      fn({
        voucherTemplate: {
          findUnique: async () => ({ id: 'tpl-1', updatedAt: currentUpdatedAt }),
          updateMany: async () => ({ count: 0 }),
          update: async () => ({ id: 'tpl-1' }),
          findUniqueOrThrow: async () => ({ id: 'tpl-1', profiles: [] }),
        },
        hotspotProfile: {
          count: async () => 0,
          updateMany: async () => ({ count: 0 }),
        },
      }),
  };

  await assert.rejects(
    () =>
      saveVoucherTemplate(
        mockDb,
        { name: 'قالب 1', htmlTemplate: '<div>card</div>', expectedUpdatedAt: '2026-12-18T09:55:00.000Z' },
        'tpl-1'
      ),
    (err: any) => err?.status === 409 && err?.code === 'TEMPLATE_CONCURRENT_MODIFICATION'
  );

  const ok = await saveVoucherTemplate(
    mockDb,
    { name: 'قالب 1', htmlTemplate: '<div>card</div>', expectedUpdatedAt: currentUpdatedAt.toISOString() },
    'tpl-1'
  );
  assert.equal(ok.id, 'tpl-1');
});
