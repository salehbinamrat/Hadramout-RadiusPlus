// Run only against a migrated disposable MariaDB on loopback.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const url = new URL(process.env.DATABASE_URL)
assert.equal(process.env.V24_DISPOSABLE_DB,'yes')
assert.equal(process.env.TEST_DATABASE_URL,url.href)
assert.equal(url.hostname,'127.0.0.1')
assert.equal(url.pathname,'/phase4_reconcile')
const {prisma:db}=require('../src/server/db/client')
const {NextRequest}=require('next/server')
const actor = randomUUID()
let allowed = true
const stub = (name,exports) => {
  const path=require.resolve(name)
  require.cache[path]={id:path,filename:path,loaded:true,exports}
}
stub('@/server/middleware/api-auth',{requirePermission:async()=>({authorized:true,userId:actor,session:{user:{username:'Trial'}}})})
stub('@/server/auth/resolve-operator-scope',{resolveSessionOperatorScope:async()=>({isGlobal:allowed,isDenied:!allowed})})
stub('@/server/services/billing/regulatory-report.service',{remindRegulatoryDeadline:async()=>{}})
const {POST,GET}=require('../src/app/api/admin/pppoe/users/[id]/deposit/route')
const {runFinancialReconciliation}=require('../src/server/cron/financial-reconciliation')
const {deleteManualLedgerRows}=require('../src/server/finance/invoice-ledger-guard')
test('customer deposit receipt and reconciliation',async t=>{
 const id=randomUUID(), requestId=randomUUID()
 const ctx={params:Promise.resolve({id})}
 const input={requestId,amount:1000,paymentMethod:'CASH'}
 const send=(data=input)=>POST(new NextRequest('http://localhost/api/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),ctx)
 await db.pppoeUser.create({data:{id,username:id,name:'trial',phone:'',password:randomUUID(),balance:0}})
 try{
  await t.test('one receipt for concurrent retries and a lost reply',async()=>{
   assert.equal((await send({amount:1000})).status,422)
   const results=await Promise.all(Array.from({length:6},()=>send()))
   for(const response of results) assert.equal(response.status,200)
   const receipts=await Promise.all(results.map(r=>r.json().then(j=>j.data)))
   assert.equal(new Set(receipts.map(x=>x.receiptId)).size,1)
   assert.equal(receipts.filter(x=>!x.replayed).length,1)
   const rows=await db.transaction.findMany({where:{pppoeUserId:id}})
   assert.equal(rows.length,1)
   assert.equal(rows[0].createdBy,actor)
   assert.equal(rows[0].amount,1000)
   assert.equal((await db.pppoeUser.findUnique({where:{id}})).balance,1000)
   assert.equal((await send({...input,amount:300})).status,409)
   assert.equal((await send({...input,requestId:randomUUID()})).status,200)
   assert.equal((await (await send()).json()).data.newBalance,1000)
   assert.equal((await db.pppoeUser.findUnique({where:{id}})).balance,2000)
   const history=async()=>(await (await GET(null,ctx)).json()).transactions
   assert.equal((await history()).length,2)
   const entry={categoryId:rows[0].categoryId,type:'INCOME',description:'lab',amount:600}
   const legacy=randomUUID(), other=randomUUID(), renewal=randomUUID()
   try{
    await db.transaction.createMany({data:[
     {...entry,id:legacy,reference:'DEPOSIT-'+id+'-1700000000000',notes:'Payment Method: TRANSFER'},
     {...entry,id:other,reference:'DEPOSIT-'+id+'-other-1700000000000'},
     {...entry,id:renewal,pppoeUserId:id,amount:-300,reference:'AUTO-RENEW-'+id},
    ]})
    const records=await history()
    assert.equal(records.length,4)
    assert.equal(records.find(r=>r.id===legacy).paymentMethod,'TRANSFER')
    assert.equal(records.find(r=>r.id===renewal).type,'AUTO_RENEWAL')
    assert.equal(records.filter(r=>r.type==='DEPOSIT').reduce((sum,r)=>sum+r.amount,0),2600)
    assert.ok(records.every(r=>r.status==='SUCCESS' && !('notes' in r)))
   }finally{await db.transaction.deleteMany({where:{id:{in:[legacy,other,renewal]}}})}
   await assert.rejects(deleteManualLedgerRows(db,{id:rows[0].id},1),/محمي/)
   allowed=false
   assert.equal((await send()).status,404)
   assert.equal((await GET(null,ctx)).status,404)
  })
  await t.test('collector repair survives a write failure, worker exit and overlapping retries',async()=>{
   const {fork}=require('node:child_process')
   const {once}=require('node:events')
   const flag={key:'collector_ledger_backfill_done'}
   const marker=()=>db.appFlag.findUnique({where:flag})
   assert.equal(await marker(),null,'use a fresh disposable database')
   const when=new Date('2026-11-01T00:30:00Z')
   const numbers=['01','02','03','04','05'].map(s=>id+'-'+s)
   // Push the last missing entry beyond a complete page of historical rows.
   const old=Array.from({length:500},(_,i)=>id+'-02x-'+i)
   numbers.push(...old)
   const invoices=numbers.map((number,i)=>({
    id:number,invoiceNumber:number,userId:id,amount:1000,paidById:actor,
    paymentMethod:i===4?'discount':'cash',status:'PAID',paidAt:when,dueDate:when,
   }))
   const row=await db.transaction.findFirstOrThrow({where:{pppoeUserId:id}})
   await db.invoice.createMany({data:invoices})
   await db.payment.createMany({data:numbers.map(n=>({id:n,invoiceId:n,status:'completed',method:'cash',amount:1000}))})
   await db.transaction.createMany({data:[numbers[3],...old].map(reference=>({
    id:randomUUID(),categoryId:row.categoryId,amount:1000,type:'INCOME',
    description:'legacy',reference,pppoeUserId:id,date:when,
   }))})
   const rows=()=>db.transaction.findMany({
    where:{reference:{in:numbers.map(n=>'INV-'+n)}},orderBy:{reference:'asc'},
    select:{reference:true,date:true,amount:true,pppoeUserId:true},
   })
   const stop=async mode=>{
    const worker=fork(require.resolve('./fixtures/collector-stop.cjs'),[mode,numbers[1]],{
     stdio:['ignore','ignore','ignore','ipc'],timeout:30000,
    })
    return (await once(worker,'exit'))[0]
   }
   try{
    assert.equal(await stop('fail'),74)
    assert.equal(await marker(),null)
    assert.equal((await rows()).length,1)
    assert.equal(await stop('exit'),75)
    assert.equal(await marker(),null)
    assert.equal((await rows()).length,1)
    const runs=await Promise.all([runFinancialReconciliation(),runFinancialReconciliation()])
    assert.equal(runs[0].ledgerBackfilled+runs[1].ledgerBackfilled,2)
    assert.ok(await marker())
    assert.equal((await runFinancialReconciliation()).ledgerBackfilled,0)
    assert.deepEqual(await rows(),numbers.slice(0,3).map(n=>({
     reference:'INV-'+n,date:when,amount:1000,pppoeUserId:id,
    })))
    assert.equal(await db.transaction.count({where:{reference:{in:[numbers[3],...old]}}}),501)
    assert.equal((await db.pppoeUser.findUniqueOrThrow({where:{id}})).balance,2000)
   } finally {
    await db.payment.deleteMany({where:{invoiceId:{in:numbers}}})
    await db.invoice.deleteMany({where:{id:{in:numbers}}})
    await db.appFlag.deleteMany({where:flag})
   }
  })
  await t.test('daily cron history, last success and late schedule survive frequent jobs',async()=>{
   const {getAllCronStatuses}=require('../src/server/cron/jobs')
   const zone=process.env.TZ
   process.env.TZ='Asia/Aden'
   const jobType='financial_reconciliation'
   const base=new Date('2026-11-01T02:00:00Z')
   const first=new Date(+base-7*86400000)
   const success={status:'success',duration:10,startedAt:first,completedAt:new Date(+first+10)}
   const rows=[{...success,id:id+'old',jobType}]
   for(let i=1;i<=6;i++){
    const at=new Date(+first+i*86400000)
    rows.push({id:id+'fail'+i,jobType,startedAt:at,completedAt:at,status:'error'})
   }
   rows.push({...success,id:id+'daily',jobType:'invoice_generate'})
   for(let i=0;i<150;i++)rows.push({...success,id:id+'fast'+i,jobType:'hotspot_sync',
    startedAt:new Date(+base-i*60000),completedAt:new Date(+base-i*60000+10)})
   try{
    await db.cronHistory.createMany({data:rows})
    const jobs=await getAllCronStatuses(new Date(+base+61000))
    const job=jobs.find(j=>j.type===jobType)
    assert.equal(job.lastRun?.status,'error')
    assert.equal(job.lastSuccessAt?.toISOString(),success.completedAt.toISOString())
    assert.equal(job.recentHistory.length,5)
    assert.equal(job.recentHistory[0].id,id+'fail6')
    assert.equal(job.nextRun,'2026-11-02T02:00:00.000Z')
    assert.equal(job.missedAt,base.toISOString())
    assert.equal(jobs.find(j=>j.type==='invoice_generate').health,'degraded')
    assert.equal(jobs.find(j=>j.type==='hotspot_sync').missedAt,null)
    assert.equal(jobs.find(j=>j.type==='auto_stop').nextRun,null)
    const early=await getAllCronStatuses(new Date(+base+30000))
    assert.equal(early.find(j=>j.type===jobType).missedAt,null)
   }finally{
    if(zone===undefined)delete process.env.TZ
    else process.env.TZ=zone
    await db.cronHistory.deleteMany({where:{id:{startsWith:id}}})
   }
  })
  await t.test('scans beyond 5,000 and returns real receipt counts',async()=>{
   const before=await db.invoice.count()
   const paid=await db.invoice.count({where:{status:'PAID'}})
   const completed=await db.payment.count({where:{status:'completed'}})
   for(let n=0;n<5101;n+=250){
    const data=Array.from({length:Math.min(250,5101-n)},(_,i)=>({
      id:id+(n+i),invoiceNumber:id+(n+i),userId:id,amount:5000,baseAmount:5000,
      invoiceType:'MONTHLY',dueDate:new Date(),status:'PAID',paidAt:new Date()
    }))
    await db.invoice.createMany({data})
    await db.payment.createMany({data:data.map(v=>({id:v.id,invoiceId:v.id,status:'completed',method:'cash',amount:v.id===id+'0'?5000:4999}))})
   }
   const result=await runFinancialReconciliation()
   assert.equal(result.totalInvoices,before+5101)
   assert.equal(result.paidInvoices,paid+5101)
   assert.equal(result.totalPayments,completed+5101)
   const mismatches=result.issues.filter(i=>i.type==='amount_mismatch' && i.entityId.startsWith(id))
   assert.equal(mismatches.length,5100)
   assert.equal(new Set(mismatches.map(i=>i.entityId)).size,5100)
  })
 }finally{
  await db.activityLog.deleteMany({where:{userId:actor}})
  await db.transaction.deleteMany({where:{pppoeUserId:id}})
  await db.payment.deleteMany({where:{invoice:{userId:id}}})
  await db.invoice.deleteMany({where:{userId:id}})
  await db.pppoeUser.delete({where:{id}})
  await db.$disconnect()
 }
})
