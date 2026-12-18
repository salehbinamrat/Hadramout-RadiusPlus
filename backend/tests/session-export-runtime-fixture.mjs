// Synthetic data and real authenticated API, isolated Debian CI only.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {PrismaClient}=require('@prisma/client');
const {encode}=require('next-auth/jwt');
const ExcelJS=require('exceljs');
const origin=process.argv[2];
assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(origin,'http://127.0.0.1:18080');
assert.equal(process.env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
const prisma=new PrismaClient(),admin='ci-session-export-admin',profile='ci-session-export-profile',router='ci-session-export-router',code='ci-session-export-card',unknown='ci-session-export-unregistered';
try{
 await prisma.adminUser.create({data:{id:admin,username:admin,name:admin,password:'fixture-no-login',role:'SUPER_ADMIN',isActive:true}});
 await prisma.router.create({data:{id:router,name:router,nasname:'192.0.2.11',ipAddress:'192.0.2.12',shortname:router,secret:randomBytes(24).toString('hex'),isActive:false}});
 await prisma.hotspotProfile.create({data:{id:profile,name:profile,costPrice:1,sellingPrice:2,speed:'',validityValue:1,validityUnit:'DAYS'}});
 await prisma.hotspotVoucher.create({data:{id:code,code,profileId:profile,routerId:router,status:'WAITING',voucherType:'same',codeType:'numeric'}});
 const row=(username,id,ip,start,upload)=>({username,acctuniqueid:id,acctsessionid:id,nasipaddress:ip,acctstarttime:new Date(start),acctsessiontime:60,acctinputoctets:upload,acctoutputoctets:BigInt(1),calledstationid:'',callingstationid:'CI-MAC',acctterminatecause:'',framedipaddress:'192.0.2.20'});
 await prisma.radacct.createMany({data:[row(code,'ci-export-1','192.0.2.11','2026-12-11T23:59:59Z',BigInt('9007199254740993')),row(code,'ci-export-2','192.0.2.12','2026-12-12T00:00:00Z',BigInt('4294967297')),row(unknown,'ci-export-3','192.0.2.11','2026-12-11T23:59:59Z',BigInt(0)),row(code,'ci-export-4','192.0.2.99','2026-12-11T23:59:59Z',null)]});
 const jwt=await encode({secret:process.env.NEXTAUTH_SECRET,maxAge:300,token:{id:admin,username:admin,name:admin,sub:admin,role:'SUPER_ADMIN'}});
 const get=(q,auth=true)=>fetch(origin+'/api/sessions/export?'+q,{headers:auth?{cookie:'next-auth.session-token='+jwt}:{},signal:AbortSignal.timeout(30000),redirect:'error'});
 const scope='mode=history&type=hotspot&routerId='+router+'&startDate=2026-12-11&endDate=2026-12-11';
 const res=await get(scope);assert.equal(res.status,200);
 const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await res.arrayBuffer()));const sheet=book.worksheets[0];assert.equal(sheet.rowCount,2);
 assert.equal(sheet.getRow(2).getCell(2).value,code);
 assert.equal(sheet.getRow(2).getCell(14).value,'9007199254740993');
 assert.equal(sheet.getRow(2).getCell(16).value,'9007199254740994');
 assert.equal(sheet.getRow(2).getCell(8).value,'2026-12-11 23:59:59');
 assert.equal(sheet.getRow(2).getCell(10).value,'1m 0s');
 const pdf=await get(scope+'&format=pdf');assert.equal(pdf.status,200);assert.equal((await pdf.json()).pdfData.rows.length,1);
 const both=await get('mode=active&type=hotspot&routerId='+router+'&search=CI-MAC&format=pdf');assert.equal(both.status,200);assert.equal((await both.json()).pdfData.rows.length,2);
 const missing=await get('mode=active&type=hotspot&search=192.0.2.20&format=pdf');assert.equal(missing.status,200);
 const missingData=(await missing.json()).pdfData;assert.ok(missingData.rows.some(r=>r[6]==='N/A'&&r[8]==='N/A'));
 const none=await get('mode=active&type=pppoe&routerId='+router+'&format=pdf');assert.equal(none.status,200);assert.equal((await none.json()).pdfData.rows.length,0);
 assert.equal((await get('type=invalid')).status,400);
 assert.equal((await get('routerId=missing')).status,404);
 assert.equal((await get(scope,false)).status,401);
 console.log('PASS: real MariaDB accounting export, service/NAS/date/search filters, exact Excel octets, and invalid/unauthenticated requests.');
}finally{
 await prisma.radacct.deleteMany({where:{acctuniqueid:{in:['ci-export-1','ci-export-2','ci-export-3','ci-export-4']}}});
 await prisma.hotspotVoucher.deleteMany({where:{id:code}});
 await prisma.hotspotProfile.deleteMany({where:{id:profile}});
 await prisma.router.deleteMany({where:{id:router}});
 await prisma.adminUser.deleteMany({where:{id:admin}});
 await prisma.$disconnect();
}
