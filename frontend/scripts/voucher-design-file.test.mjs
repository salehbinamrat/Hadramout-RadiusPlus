import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCardDesign,decodeDesignImage,designImageFromDataUrl,MAX_IMAGE_BYTES} from '../src/lib/voucher-design-file.ts';
const item={id:'u-1',field:'username',x:3,y:3,width:20,height:6,fontPt:10,color:'#000000',bold:true,align:'center',text:'private-value'};
const design={version:1,name:'قالب تجريبي',size:{width:60,height:35},mode:'username-only',fit:'contain',items:[item],background:null};
test('roundtrip design geometry and strip non-custom sample values',()=>{
 const canonical=parseCardDesign(design);
 assert.equal(canonical.items[0].text,'USER1234');
 assert.deepEqual(parseCardDesign(JSON.parse(JSON.stringify(canonical))),canonical);
 assert.equal(parseCardDesign({...design,items:[{...item,field:'custom',text:'نص خاص'}]}).items[0].text,'نص خاص');
});
test('reject unsupported versions, extra fields, duplicates and invalid geometry',()=>{
 for(const bad of [{...design,version:2},{...design,html:'<script>'},{...design,name:''},{...design,size:{width:0,height:35}},{...design,items:[item,item]},{...design,items:[{...item,x:50}]},{...design,items:[{...item,y:NaN}]},{...design,items:[{...item,field:'__proto__'}]},{...design,items:[{...item,color:'url(x)'}]},{...design,items:[{...item,align:'inherit'}]},{...design,items:[{...item,text:'x'.repeat(121)}]}])assert.throws(()=>parseCardDesign(bad));
});
test('bounded canonical raster encoding and no external URL or SVG',()=>{
 const png={type:'image/png',base64:Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')};
 assert.equal(decodeDesignImage(png).bytes.length,8);
 assert.deepEqual(parseCardDesign({...design,background:png}).background,png);
 assert.deepEqual(designImageFromDataUrl(`data:${png.type};base64,${png.base64}`),png);
 assert.equal(designImageFromDataUrl(null),null);
 for(const invalid of ['https://example.test/image.png','data:image/svg+xml;base64,AAAA','data:image/png;base64,AAAA',''])assert.throws(()=>designImageFromDataUrl(invalid));
 for(const bad of [{...png,type:'image/svg+xml'},{...png,type:'image/jpeg'},{...png,base64:'https://x'},{...png,base64:'AAAA='},{...png,base64:'A'.repeat(Math.ceil(MAX_IMAGE_BYTES/3)*4+4)},{...png,url:'https://x'}])assert.throws(()=>decodeDesignImage(bad));
});
test('both parsers accept serial, QR and allowed optional font without accepting arbitrary CSS',async()=>{
 const backend=await import('../../backend/src/lib/voucher-design-file.ts');
 const next={...design,items:[{...item,field:'serial',fontFamily:'monospace'},{...item,id:'q-1',field:'qr',fontFamily:'Cairo, sans-serif'}]};
 const parsed=parseCardDesign(next);
 assert.equal(parsed.items[0].text,'SN-0001');assert.equal(parsed.items[1].text,'QR');assert.equal(parsed.items[0].fontFamily,'monospace');
 assert.deepEqual(backend.parseCardDesign(next),parsed);
 for(const fontFamily of ['url(https://example.invalid)','Arial; color:red','',123]){const bad={...design,items:[{...item,fontFamily}]};assert.throws(()=>parseCardDesign(bad));assert.throws(()=>backend.parseCardDesign(bad));}
});
