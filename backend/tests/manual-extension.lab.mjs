// From backend: node --import tsx tests/manual-extension.lab.mjs
// Only disposable local MariaDB. The HTTP/user session is synthetic; no task worker is run.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { PrismaClient } from '@prisma/client';
import * as settlement from '../src/server/finance/settle-invoice.ts';
import * as scopeTools from '../src/server/auth/tenant-scope.ts';

const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.protocol, 'mysql:');
assert.match(url.pathname, /^\/phase1_(baseline|qa)$/);
assert.equal(url.search, '');
assert.equal(url.hash, '');
const db = new PrismaClient({ datasourceUrl: url.href });
const id = randomUUID(), next = randomUUID(), legacy = randomUUID(), owner = randomUUID();
const plan = randomUUID(), alternate = randomUUID();
const oldExpiry = new Date('2098-02-03T09:00:00.000Z');
const newExpiry = new Date(oldExpiry.getTime() + 7 * 86400000);
const input = { profileId: alternate, expectedExpiredAt: oldExpiry.toISOString(), expectedAmount: 4950, idempotencyKey: randomUUID() };
let fail = false, errors = 0, finance = true;
const scope = { userId: owner, isDenied: false, isGlobal: true, allowedRouterIds: [], allowedAreaId: null };
const live = db.$extends({query: { externalTask: { async createMany({args, query}) {
  if (fail) { errors++; throw Error('LAB_TASK_FAILURE'); }
  return query(args);
} } } });
const require = createRequire(import.meta.url);
function compile(path, stubs) {
  const code = ts.transpileModule(readFileSync(new URL('../src/' + path, import.meta.url), 'utf8'), {
    compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS},
  }).outputText;
  const exports = {};
  new Function('exports','require',code)(exports, k => stubs[k] ?? require(k));
  return exports;
}
const invoiceService = compile('server/services/billing/invoice.service.ts', { 'server-only': {} });
const route = compile('app/api/pppoe/users/[id]/extend/route.ts', {
  'next/server': {NextResponse: Response}, '@/server/db/client': {prisma: live},
  '@/server/auth/resolve-operator-scope': {resolveSessionOperatorScope:async()=>scope},
  '@/server/middleware/api-auth': {
    requirePermission: async p => ({authorized:p==='customers.edit',userId:owner,session:{}}),
    checkPermission: async (actor,p) => ({authorized:finance && actor===owner && p==='invoices.edit',response:Response.json({}, {status:403})}),
  },
  '@/server/auth/tenant-scope': scopeTools, '@/server/services/billing/invoice.service': invoiceService,
  '@/server/finance/settle-invoice':settlement,
});
const send = (body=input, userId=id) => route.POST(new Request('http://localhost/api/pppoe/users/'+userId+'/extend',{
  method:'POST',body:JSON.stringify(body),
}),{params:Promise.resolve({id:userId})});
const customer = userId => db.pppoeUser.findUniqueOrThrow({where:{id:userId}});
const sales = userId => db.invoice.findMany({where:{userId},include:{payments:true}});
const income = userId => db.transaction.findMany({where:{pppoeUserId:userId}});
const assertSingle = async (uid, status, profileId) => {
  const bills = await sales(uid);
  assert.equal(bills.length,1);
  const [bill] = bills;
  assert.equal(bill.status,'PAID');
  assert.equal(bill.invoiceType,'RENEWAL');
  assert.equal(bill.amount,4950);
  assert.equal(bill.baseAmount,4500);
  assert.equal(Number(bill.taxRate),10);
  assert.equal(bill.paidAt instanceof Date,true);
  assert.equal(bill.dueDate.toISOString(),newExpiry.toISOString());
  assert.equal(bill.payments.length,1);
  assert.equal(bill.payments[0].status,'completed');
  assert.equal(bill.payments[0].amount,4950);
  const ledger = await income(uid);
  assert.equal(ledger.length,1);
  assert.equal(ledger[0].amount,4950);
  assert.equal(ledger[0].reference,'INV-'+bill.invoiceNumber);
  const user = await customer(uid);
  assert.equal(user.status,'active');
  assert.equal(user.balance,150);
  assert.equal(user.profileId,profileId);
  assert.equal(user.expiredAt.toISOString(),newExpiry.toISOString());
  const jobs = await db.externalTask.findMany({where:{entityType:'invoice',entityId:bill.id}});
  const expected = ['payment_wa','payment_email','payment_push','payment_first'];
  if (status==='isolated' || profileId!==plan) expected.push('payment_activate');
  assert.deepEqual(jobs.map(x=>x.operation).sort(),expected.sort());
  assert.ok(jobs.every(x=>x.status==='PENDING'));
  return bill;
};
try {
  await db.pppoeProfile.createMany({data:[plan,alternate].map(key=>({
    id:key,name:key,price:5000,downloadSpeed:1,uploadSpeed:1,groupName:key,ppnActive:true,ppnRate:10,validityUnit:'DAYS',validityValue:7,
  }))});
  await db.pppoeUser.createMany({data:[id,next,legacy].map(key=>({
    id:key,username:key,password:randomUUID(),name:'Lab',phone:'',profileId:plan,status:key===next?'isolated':'active',
    subscriptionType:'PREPAID',balance:150,discount:500,expiredAt:oldExpiry,
  }))});
  finance=false;
  assert.equal((await send()).status,403);
  finance=true;
  scope.isGlobal=false;
  assert.equal((await send()).status,403);
  scope.isGlobal=true;
  assert.equal((await send({...input,expectedAmount:5000})).status,409);
  assert.equal((await send({...input,expectedProfileUpdatedAt:oldExpiry.toISOString()})).status,409);
  fail=true;
  assert.equal((await send()).status,500);
  fail=false;
  assert.equal(errors,1);
  assert.equal((await sales(id)).length,0);
  assert.equal((await income(id)).length,0);
  assert.equal((await customer(id)).profileId,plan);
  assert.equal((await customer(id)).expiredAt.toISOString(),oldExpiry.toISOString());
  const attempts=await Promise.all([send(),send(),send()]);
  assert.deepEqual(attempts.map(x=>x.status),[200,200,200]);
  const responses=await Promise.all(attempts.map(x=>x.json()));
  assert.equal(responses.filter(r=>r.replay).length,2);
  assert.ok(responses.every(r=>r.activationPending && r.newExpiredAt===newExpiry.toISOString()));
  const bill=await assertSingle(id,'active',alternate);
  assert.ok(responses.every(r=>r.invoiceId===bill.id && r.profileChanged));
  assert.equal((await send({...input,profileId:plan})).status,409);
  assert.equal((await send(input,next)).status,409);
  assert.equal((await send({...input,idempotencyKey:randomUUID()})).status,409);
  await assertSingle(id,'active',alternate);
  assert.equal((await send({...input,idempotencyKey:randomUUID(),profileId:plan},next)).status,200);
  await assertSingle(next,'isolated',plan);
  const oldClient=()=>send({profileId:plan},legacy);
  const repeated=await Promise.all([oldClient(),oldClient()]);
  assert.deepEqual(repeated.map(x=>x.status).sort(),[200,409]);
  await assertSingle(legacy,'active',plan);
  const due=randomUUID();
  await db.invoice.create({data:{id:due,invoiceNumber:due,userId:legacy,amount:4950,dueDate:new Date(),status:'PENDING'}});
  assert.equal((await send({...input,profileId:plan,expectedExpiredAt:newExpiry.toISOString(),idempotencyKey:randomUUID()},legacy)).status,409);
  assert.equal((await income(legacy)).length,1);
  console.log('PASS M06 /extend: scope, permission, stale amount/profile/expiry, outbox rollback, 3 concurrent attempts => 1 payment, 1 income, 7 days, 4,950 after discount/tax; isolation, profile change, mismatch, keyless repeat and existing invoice guarded.');
} finally {
  await db.$disconnect();
}
