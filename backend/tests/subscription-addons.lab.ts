// Run only on the migrated disposable phase1_inv database using node --import tsx --test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { changeSubscriptionAddon, AddonConflict } from '../src/server/finance/subscription-addons';
import { buildOperatorScope } from '../src/server/auth/tenant-scope';
import { companyDate, companyMonthRange } from '../src/server/services/billing/invoice-schedule';

const url = new URL(process.env.DATABASE_URL || '');
assert.equal(url.protocol, 'mysql:');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase1_inv');
assert.ok(!url.search && !url.hash);

test('M01/M06: recurring add-ons affect only open subscription periods and preserve checkout totals', async t => {
  const db = new PrismaClient();
  t.after(() => db.$disconnect());
  const userId = randomUUID();
  const scope = buildOperatorScope({ id: 'reviewer', role: 'SUPER_ADMIN' });
  const now = new Date();
  const { year, month } = companyDate(now);
  const first = companyMonthRange(year, month).start;
  const old = new Date(first.getTime() - 1);
  await db.pppoeUser.create({ data: { id: userId, username: userId, password: randomUUID(), name: 'Lab', phone: '' } });
  // Include prior invoices so the optimizer sees a populated ledger.
  // An empty lab hid a status-index deadlock with a concurrent receipt.
  const history = Array.from({length: 32}, () => randomUUID());
  await db.pppoeUser.createMany({data:history.map(id => ({
    id,username:id,password:randomUUID(),name:'History',phone:'',
  }))});
  await db.invoice.createMany({data:history.map(id => ({
    id, invoiceNumber:'LAB-'+id,userId:id,invoiceType:'RENEWAL' as const,
    status:'PAID' as const,amount:3000,dueDate:old,paidAt:old,
  }))});
  const type = await db.addonType.create({ data: { name: 'Monthly lab', price: 70, isRecurring: true } });
  const add = {
    action: 'start', addonTypeId: type.id, userId, date: now, priceOverride: 100,
  } as const;
  const ids: string[] = [];
  for (const [index, invoiceType] of (['MONTHLY','RENEWAL','TOPUP','INSTALLATION','ADDON','MONTHLY','MONTHLY','RENEWAL'] as const).entries()) {
    const id = userId + '-' + index;
    ids.push(id);
    await db.invoice.create({data: {
      id, invoiceNumber: 'INV-' + id, userId, invoiceType, amount: 3000, dueDate: index === 6 ? old : first,
      status: index === 1 ? 'OVERDUE' : index === 5 ? 'PAID' : index === 7 ? 'CANCELLED' : 'PENDING',
      paidAt: index === 5 ? now : null,
    }});
  }
  const totals = async () => (await db.invoice.findMany({
    where: { userId }, select: { amount: true, addonAmount: true, invoiceAddons: true }, orderBy: { id: 'asc' },
  })).map(i => [i.amount, i.addonAmount, i.invoiceAddons.length]);
  const initial = await totals();
  const charged = initial.map((row, n) => n < 2 ? [3100, 100, 1] : row);
  const pending = await db.paymentProof.create({
    data: { invoiceId: ids[1], username: userId, amount: 3000, status: 'pending' },
  });
  await assert.rejects(changeSubscriptionAddon(db, scope, add), AddonConflict);
  assert.deepEqual(await totals(), initial);
  assert.equal(await db.customerAddon.count({where: {pppoeUserId: userId}}), 0);
  await db.paymentProof.update({ where: { id: pending.id }, data: { status: 'rejected' } });

  const edits = await Promise.allSettled([1,2].map(() => changeSubscriptionAddon(db, scope, add)));
  assert.equal(edits.filter(result => result.status === 'fulfilled').length, 1);
  assert.deepEqual(await totals(), charged);
  const active = await db.customerAddon.findMany({where: {pppoeUserId: userId, endDate: null}});
  assert.equal(active.length, 1);
  const stop = { action: 'stop', assignmentId: active[0].id } as const;
  const payment = await db.paymentAttempt.create({
    data: { invoiceId: ids[1], orderId: randomUUID(), gateway: 'fixture', amount: 3100, status: 'PENDING' },
  });
  await assert.rejects(changeSubscriptionAddon(db, scope, stop), AddonConflict);
  assert.deepEqual(await totals(), charged);
  assert.equal((await db.customerAddon.findUniqueOrThrow({ where: { id: stop.assignmentId } })).endDate, null);
  await db.paymentAttempt.update({ where: { id: payment.id }, data: { status: 'EXPIRED' } });

  // A payment wins the invoice lock during an edit. Never change the paid bill,
  // even if a serializable conflict makes the operator re-open the form.
  let unlock!: () => void;
  const locked = new Promise<void>(resolve => { unlock = resolve; });
  const posted = db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${ids[1]} FOR UPDATE`;
    unlock();
    await new Promise(resolve => setTimeout(resolve, 35));
    await tx.invoice.update({ where: { id: ids[1] }, data: { status: 'PAID', paidAt: new Date() } });
  });
  await locked;
  const attempted = changeSubscriptionAddon(db, scope, stop);
  const result = await Promise.allSettled([posted, attempted]);
  if (result[0].status === 'rejected') throw result[0].reason;
  if (result[1].status === 'rejected') {
    assert.ok(result[1].reason instanceof AddonConflict);
    assert.deepEqual(await totals(), charged);
    await changeSubscriptionAddon(db, scope, stop);
  }
  const final = initial.map((row, i) => i === 1 ? [3100, 100, 1] : row);
  assert.deepEqual(await totals(), final);
  await assert.rejects(changeSubscriptionAddon(db, scope, stop), AddonConflict);
  assert.deepEqual(await totals(), final);
});
