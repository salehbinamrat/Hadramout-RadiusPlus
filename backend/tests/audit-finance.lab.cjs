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
