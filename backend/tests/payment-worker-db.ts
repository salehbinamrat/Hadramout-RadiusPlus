// Opt-in. Use an empty, migrated local MariaDB. No router or messaging provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma as db } from '../src/server/db/client';
import { settleInvoice } from '../src/server/finance/settle-invoice';
import { executePaymentTask } from '../src/server/finance/payment-tasks';
import { processExternalTasks } from '../src/server/services/external-task-processor.service';
import {
  claimTask, markTaskSuccess, recoverStalePaymentClaims,
} from '../src/server/services/external-task.service';

test('payment queue recovers crash, scopes NAS writes, defers notices and leaves accounting intact', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/phase1_qa');
  assert.equal(url.search, '');
  const prefix = 'pw_' + crypto.randomUUID().slice(0,8);
  const invoiceId = prefix + '_invoice';
  const topupId = prefix + '_topup';
  const renewalId = prefix + '_renewal';
  const newPlan = prefix + '_new';
  const userId = prefix + '_user';
  const routerId = prefix + '_router';
  const user = { id: userId, username: userId, name: 'اختبار معزول', phone: '-', password: crypto.randomUUID() };
  const groupName = prefix + '_group';
  const ip = '192.0.2.12';
  const activation = { entityType: 'invoice', entityId: invoiceId, operation: 'payment_activate' };
  const read = () => db.externalTask.findFirstOrThrow({ where: activation });
  const now = new Date();
  try {
    assert.equal(await db.externalTask.count(), 0);
    assert.equal(await db.whatsapp_providers.count(), 0);
    assert.equal(await db.emailSettings.count(), 0);
    await db.router.create({ data: {
      id: routerId, name: routerId, authMode: 'radius', shortname: prefix, ipAddress: ip,
      nasname: ip, secret: crypto.randomUUID(), isActive: false,
    } });
    await db.pppoeProfile.create({ data: {
      id: prefix, name: prefix, price: 3000, groupName, downloadSpeed: 1, uploadSpeed: 1,
    } });
    await db.pppoeUser.create({ data: {
      ...user, routerId, status: 'isolated', profileId: prefix, ipAddress: '192.0.2.37', subscriptionType: 'PREPAID',
      expiredAt: new Date(now.getTime() + 7 * 86400_000),
    } });
    await db.invoice.create({ data: {
      id: invoiceId, invoiceNumber: invoiceId, amount: 3000, dueDate: now, userId,
    } });
    for (const nas_identifier of [null, routerId, 'other']) {
      const primary = { username: user.username, nas_identifier };
      await db.radcheck.create({ data: { ...primary, attribute: 'Auth-Type', value: 'Reject' } });
      await db.radusergroup.create({ data: { ...primary, groupname: 'isolir' } });
      await db.radreply.create({ data: { ...primary, attribute: 'Reply-Message', value: 'old' } });
    }
    const paid = await db.$transaction(tx => settleInvoice(tx, {
      invoiceId, paidAt: now, method: 'cash', paymentMethod: 'cash', notes: 'lab',
    }));
    assert.equal(paid.state, 'settled');
    const task = await read();
    assert.equal(task.status, 'PENDING');
    assert.ok(!JSON.stringify(task.payload).includes(user.password));
    assert.equal(await executePaymentTask({ ...task, operation: 'payment_wa' }), null);
    const planChange = { ...task, payload: { ...(task.payload as object), wasDisabled: false, profileChanged: true } };
    assert.equal(await executePaymentTask({ ...planChange, operation: 'payment_email' }), null);
    await assert.rejects(executePaymentTask(planChange), /PAYMENT_ROUTER_INACTIVE/);

    // Two competing workers can never own the same task.
    const claimed = await Promise.all([claimTask(db, task.id), claimTask(db, task.id)]);
    assert.equal(claimed.filter(Boolean).length, 1);
    assert.equal(await recoverStalePaymentClaims(), 0);
    const lostClaim = new Date(now.getTime() - 11 * 60_000);
    await db.externalTask.update({ where: { id: task.id }, data: { lastAttemptAt: lostClaim } });
    assert.equal(await recoverStalePaymentClaims(), 1);
    assert.equal(await markTaskSuccess(task.id, lostClaim, 'late result'), false);
    assert.equal((await read()).retryCount, 1);
    async function run() {
      await db.externalTask.updateMany({
        where: { entityId: invoiceId, status: 'PENDING' }, data: { nextRetryAt: null },
      });
      return processExternalTasks();
    }
    // No external call, and a failure keeps notices waiting without spending attempts.
    assert.equal((await run()).failed, 1);
    assert.equal((await read()).lastError, 'PAYMENT_ROUTER_INACTIVE');
    const notice = await db.externalTask.findFirstOrThrow({ where: { ...activation, operation: 'payment_wa' } });
    assert.equal(notice.status, 'PENDING');
    assert.equal(notice.retryCount, 0);
    assert.equal(await db.radcheck.count({ where: { username: userId, attribute: 'Auth-Type' } }), 3);
    await db.router.update({ where: { id: routerId }, data: { isActive: true } });
    await db.radacct.create({ data: {
      username: userId, nasipaddress: ip, acctuniqueid: prefix, acctsessionid: prefix, acctstarttime: new Date(+now - 30_000),
      calledstationid: '', callingstationid: '', acctterminatecause: '', framedipaddress: '',
    } });
    assert.equal((await run()).failed, 1);
    assert.equal((await read()).lastError, 'PAYMENT_REAUTH_PENDING');
    assert.equal((await db.radacct.findUniqueOrThrow({ where: { acctuniqueid: prefix } })).acctstoptime, null);
    await db.radacct.update({ where: { acctuniqueid: prefix }, data: { acctstoptime: new Date() } });
    assert.equal((await run()).failed, 0);
    assert.equal((await read()).status, 'SUCCESS');
    assert.equal((await run()).failed, 0);
    assert.equal(await db.externalTask.count({ where: { status: { not: 'SUCCESS' } } }), 0);
    assert.equal(await db.externalTask.count({ where: { operation: { startsWith: 'payment_first_' } } }), 2);
    assert.equal((await processExternalTasks()).processed, 0);
    for (const nas_identifier of [null, routerId, 'other']) {
      const where = { username: userId, nas_identifier };
      assert.equal((await db.radusergroup.findFirstOrThrow({ where })).groupname, nas_identifier === routerId ? groupName : 'isolir');
      assert.equal(await db.radcheck.count({ where: { ...where, attribute: 'Auth-Type' } }), nas_identifier === routerId ? 0 : 1);
      assert.equal(await db.radreply.count({ where: { ...where, attribute: 'Reply-Message' } }), nas_identifier === routerId ? 0 : 1);
    }

    // A router mode change may not turn a RADIUS account into a local account.
    await db.pppoeUser.update({ where: { id: userId }, data: { syncedToRadius: true } });
    await db.router.update({ where: { id: routerId }, data: { authMode: 'local' } });
    await assert.rejects(executePaymentTask(task), /PAYMENT_OWNERSHIP_MISMATCH/);
    await db.router.update({ where: { id: routerId }, data: { authMode: 'radius' } });

    // A stale task cannot re-open a suspended service, follow a move, or affect another NAS.
    await db.pppoeUser.update({ where: { id: userId }, data: { status: 'stop' } });
    assert.equal(await executePaymentTask(task), 'superseded');
    await db.pppoeUser.update({ where: { id: userId }, data: { status: 'active', routerId: null } });
    await assert.rejects(executePaymentTask(task), /PAYMENT_OWNER_CHANGED/);
    assert.equal(await db.payment.count({ where: { invoiceId } }), 1);
    assert.equal(await db.transaction.count({ where: { reference: 'INV-' + invoiceId } }), 1);
    assert.equal((await db.pppoeUser.findUniqueOrThrow({ where: { id: userId } })).expiredAt?.getTime(),
      paid.newExpiredAt?.getTime());
    // A paid extension can change the profile of an already active subscriber.
    // Retry twice in the NULL scope. Other NAS rows and the receipt are stable.
    await db.pppoeProfile.create({ data: {
      id: newPlan, name: newPlan, price: 3200, groupName: newPlan, downloadSpeed: 2, uploadSpeed: 2,
      validityUnit: 'DAYS', validityValue: 7,
    } });
    await db.invoice.create({ data: {
      id: renewalId, invoiceNumber: renewalId, amount: 3200, invoiceType: 'RENEWAL', dueDate: now, userId,
    } });
    await db.$transaction(tx => settleInvoice(tx, {
      invoiceId: renewalId, paidAt: now, method: 'cash', paymentMethod: 'cash', notes: 'lab',
      manualRenewalProfileId: newPlan,
    }));
    const renewal = await db.externalTask.findFirstOrThrow({ where: { ...activation, entityId: renewalId } });
    assert.equal(await executePaymentTask({ ...renewal, operation: 'payment_email' }), null);
    for (let i = 0; i < 2; i++) assert.equal(await executePaymentTask(renewal), 'radius profile applied');
    const nullOwner = { username: userId, nas_identifier: null };
    assert.equal(await db.radusergroup.count({ where: nullOwner }), 1);
    assert.equal((await db.radusergroup.findFirstOrThrow({ where: nullOwner })).groupname, newPlan);
    assert.equal(await db.radcheck.count({ where: { ...nullOwner, attribute: 'Cleartext-Password' } }), 1);
    assert.equal(await db.radusergroup.count({ where: { username: userId, nas_identifier: routerId, groupname: groupName } }), 1);
    assert.equal(await db.payment.count({ where: { invoiceId: renewalId } }), 1);
    await db.pppoeUser.update({ where: { id: userId }, data: { email: 'test@example.test' } });
    await db.invoice.create({ data: {
      id: topupId, invoiceNumber: topupId, amount: 3000, invoiceType: 'TOPUP', dueDate: now, userId,
    } });
    await db.$transaction(tx => settleInvoice(tx, {
      invoiceId: topupId, paidAt: now, method: 'cash', paymentMethod: 'cash', notes: 'lab',
    }));
    const topup = await db.externalTask.findFirstOrThrow({ where: { entityId: topupId } });
    assert.equal(topup.operation, 'payment_topup');
    assert.equal(await executePaymentTask(topup), 'whatsapp disabled or no recipient');
    assert.equal(await executePaymentTask(topup), 'whatsapp disabled or no recipient');
    const email = await db.externalTask.findMany({ where: { entityId: topupId, operation: 'payment_topup_email' } });
    assert.equal(email.length, 1);
    assert.equal(await executePaymentTask(email[0]), 'email disabled');
    await assert.rejects(executePaymentTask({ ...topup, operation: 'payment_activate' }), /UNEXPECTED_ACTIVATION/);
    await db.invoice.update({ where: { id: topupId }, data: { status: 'CANCELLED' } });
    assert.equal(await executePaymentTask(topup), 'superseded');
    assert.equal(await executePaymentTask(email[0]), 'superseded');
    console.log('Worker: lease recovered, 2 failures retried, no extra receipt, no cross-site changes, no external contacts.');
  } finally {
    const ids = [invoiceId, topupId, renewalId];
    await db.externalTask.deleteMany({ where: { entityType: 'invoice', entityId: { in: ids } } });
    await db.radacct.deleteMany({ where: { acctuniqueid: prefix } });
    await db.radusergroup.deleteMany({ where: { username: userId } });
    await db.radcheck.deleteMany({ where: { username: userId } });
    await db.radreply.deleteMany({ where: { username: userId } });
    await db.transaction.deleteMany({ where: { reference: { in: ids.map(id => 'INV-' + id) } } });
    await db.payment.deleteMany({ where: { invoiceId: { in: ids } } });
    await db.invoice.deleteMany({ where: { id: { in: ids } } });
    await db.pppoeUser.deleteMany({ where: { id: userId } });
    await db.pppoeProfile.deleteMany({ where: { id: { in: [prefix, newPlan] } } });
    await db.router.deleteMany({ where: { id: routerId } });
    await db.$disconnect();
  }
});
