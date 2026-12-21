// Loopback MariaDB only. Device identities and the push receiver are fixtures.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const url=new URL(process.env.DATABASE_URL)
assert.equal(url.hostname,'127.0.0.1')
assert.equal(url.pathname,'/phase4_audit')
assert.equal(process.env.V24_DISPOSABLE_DB,'yes')
assert.equal(process.env.TEST_DATABASE_URL,url.href)
const {prisma:db}=require('../src/server/db/client')
const {dispatchCycle}=require('../src/server/antennas/notify')
test('sector alerts and recovery span equal-timestamp pages with two workers',async t=>{
 const routerId=randomUUID()
 const fixture={antennaEvent:db.antennaEvent,appFlag:db.appFlag,adminUser:{
   findUnique:async()=>({id:'lab',username:'lab',role:'SUPER_ADMIN',isActive:true})
 }}
 const receivers=process.env.ANTENNA_RECIPIENTS
 process.env.ANTENNA_RECIPIENTS=JSON.stringify([{network:routerId,admin:'lab'}])
 try{
  const nodes=Array.from({length:500},(_,i)=>({id:randomUUID(),name:'Test '+i,routerId,areaId:'area',
    address:'10.220.'+Math.floor(i/250)+'.'+(i%250+1),fingerprint:randomUUID(),vault:'test',
    state:'ONLINE',config:{site:'site',tower:'tower',sector:'sector'}}))
  await db.antennaNode.createMany({data:nodes})
  for(const count of [2,99,100,101,500]) await t.test(String(count),async()=>{
   const at=new Date(Date.now()-(count===2?12000:30000))
   const events=nodes.slice(0,count).map(n=>({id:randomUUID(),nodeId:n.id,at,code:'UNREACHABLE',kind:'ALERT',context:{due:0}}))
   if(count===2)events[1].at=new Date(+at+9000)
   const messages=[]
   const deliver=()=>dispatchCycle(fixture,async()=>true,async(id,msg)=>{messages.push(msg);return {sent:1}})
   for(const batch of [events,events.map(e=>({...e,id:randomUUID(),kind:'RECOVERY',context:{due:0,parent:e.id}}))]){
    await db.antennaEvent.createMany({data:batch})
    await Promise.all([deliver(),deliver()])
    await deliver()
    assert.equal(await db.antennaEvent.count({where:{id:{in:batch.map(e=>e.id)},notified:{not:null}}}),count)
   }
   assert.equal(messages.length,2)
   assert.ok(messages[0].title.includes('تنبيه') && messages[1].title.includes('تعافي'))
   for(const m of messages)assert.ok(m.body.endsWith(' · '+count+' جهاز'))
  })
 }finally{
  if(receivers==null)delete process.env.ANTENNA_RECIPIENTS
  else process.env.ANTENNA_RECIPIENTS=receivers
  await db.antennaEvent.deleteMany({where:{node:{routerId}}})
  await db.antennaNode.deleteMany({where:{routerId}})
  await db.$disconnect()
 }
})
