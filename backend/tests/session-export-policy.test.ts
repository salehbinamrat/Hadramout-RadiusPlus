import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseSessionExport,resolveExportRouter,addBytes,sumBytes,exactBytes,displayBytes,parseRecordedBytes,parseRecordedDuration} from '../src/lib/session-export-policy';
test('export scope rejects invalid or duplicate filters, preserves literal search and calendar end',()=>{
 const parse=(s:string)=>parseSessionExport(new URLSearchParams(s));
 assert.deepEqual(parse('mode=history&type=hotspot&routerId=r1&search=%25&startDate=2026-12-01&endDate=2026-12-11'),{format:'excel',mode:'history',type:'hotspot',routerId:'r1',username:null,search:'%',start:'2026-12-01 00:00:00',endExclusive:'2026-12-12 00:00:00'});
 for(const s of ['type=bad','mode=bad','format=csv','mode=active&startDate=2026-12-01','startDate=2026-02-30','startDate=2026-12-12&endDate=2026-12-11','type=hotspot&type=pppoe','unknown=x'])assert.equal(parse(s),null,s);
 assert.equal(parse('endDate=2026-12-31')?.endExclusive,'2027-01-01 00:00:00');
});
test('NAS identity maps both addresses and rejects missing or shared identity',()=>{
 const r={id:'one',name:'one',nasname:'192.0.2.1',ipAddress:'192.0.2.2'};
 assert.deepEqual(resolveExportRouter([r],'one'),{addresses:['192.0.2.1','192.0.2.2'],error:null});
 assert.equal(resolveExportRouter([r],'missing').error,'missing');
 assert.equal(resolveExportRouter([r,{...r,id:'two'}],'one').error,'ambiguous');
 assert.equal(resolveExportRouter([r],null).addresses,null);
});
test('exact counters remain intact above 4 GiB and Number safe range; missing differs from zero',()=>{
 const a=BigInt('4294967297'),b=BigInt('9007199254740993');
 assert.equal(exactBytes(addBytes(a,b)),'9007203549708290');
 assert.equal(displayBytes(a),'4.00 GiB');
 assert.equal(exactBytes(sumBytes([a,b])),'9007203549708290');
 assert.equal(exactBytes(BigInt(0)),'0');
 assert.equal(exactBytes(null),'');
 assert.equal(displayBytes(null),'N/A');
 assert.equal(sumBytes([a,null]),null);
 assert.equal(addBytes(a,BigInt(-1)),null);
});


test('MariaDB decimal text projection preserves exact unsigned counters and duration',()=>{
 assert.equal(parseRecordedBytes('9007199254740993'),BigInt('9007199254740993'));
 assert.equal(parseRecordedBytes('4294967297'),BigInt('4294967297'));
 assert.equal(parseRecordedBytes(null),null);
 assert.equal(parseRecordedBytes('0'),BigInt(0));
 assert.equal(parseRecordedDuration('4294967295'),4294967295);
 assert.equal(parseRecordedDuration('60'),60);
 assert.equal(parseRecordedDuration(null),null);
 for(const v of [9007199254740992,BigInt(1),'1.5','-1',''])assert.throws(()=>parseRecordedBytes(v));
 for(const v of [60,BigInt(60),'4294967296','-1','1.5'])assert.throws(()=>parseRecordedDuration(v));
});
