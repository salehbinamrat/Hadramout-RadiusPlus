// Disposable MariaDB only, after migrations. Run with
// node --conditions=react-server --import tsx --test tests/customer-debt.lab.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('M17 customer history, pinned debt and proof eligibility', async () => {
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.protocol, 'mysql:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/phase2_debt');

  const dir = await mkdtemp(join(tmpdir(), 'm17-uploads-'));
  process.env.UPLOAD_DIR = dir;
  const { prisma: db } = await import('../src/server/db/client');
  const { GET } = await import('../src/app/api/customer/invoices/route');
  const { POST } = await import('../src/app/api/customer/invoices/[id]/manual-payment/route');
  const { POST: appendFile } = await import('../src/app/api/customer/payments/[id]/proof/route');
  const { GET: manual } = await import('../src/app/api/pay/manual/route');
  const { GET: manualLink } = await import('../src/app/api/pay/[token]/route');
  const { GET: checkout } = await import('../src/app/api/invoices/by-token/[token]/route');
  const { GET: prepare } = await import('../src/app/api/customer/invoices/payment/route');
  const userId = randomUUID(), other = randomUUID(), profileId = randomUUID();
  const ids = ['due', 'foreign', 'cancel', 'zero', 'a', 'b'].map(s => userId + '-' + s);
  const [due, foreign, cancel, zero, tieA, tieB] = ids;
  const token = randomUUID();
  const headers = { authorization: 'Bearer ' + token };
  const get = async (q = '') => GET(new NextRequest('http://localhost/api/customer/invoices?' + q, { headers }));
  const data = async (q = '') => {
    const response = await get(q);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const send = async (id: string, amount = 4500, append = false) => {
    const body = new FormData();
    body.set('bankName', 'Lab');
    body.set('accountName', 'Lab');
    body.set('expectedAmount', String(amount));
    if (append) body.set('file', new File(['fixture'], 'test.png', { type: 'image/png' }));
    const req = new NextRequest('http://localhost/', { method: 'POST', headers, body });
    return (append ? appendFile : POST)(req, { params: Promise.resolve({ id }) });
  };
  const date = (i: number) => new Date(Date.UTC(2025, 1, 1 + i));
  const row = (id: string, day: number) => ({
    id, userId, invoiceNumber: 'LAB-' + id, amount: 4500, dueDate: date(day),
  });
  try {
    await db.pppoeProfile.create({ data: { id: profileId, name: profileId, groupName: profileId,
      price: 4500, downloadSpeed: 1, uploadSpeed: 1, validityUnit: 'DAYS', validityValue: 7 } });
    for (const id of [userId, other]) await db.pppoeUser.create({ data: {
      id, name: 'Debt lab', username: id, phone: '', password: randomUUID(), profileId, status: 'active',
    } });
    await db.customerSession.create({ data: {
      userId, phone: '', verified: true, token, expiresAt: new Date(Date.now() + 600000),
    } });
    await db.invoice.createMany({ data: [
      ...Array.from({ length: 50 }, (_, i) => ({ ...row(userId + '-paid-' + i, 1), status: 'PAID' as const })),
      { ...row(due, 0), status: 'OVERDUE' }, { ...row(foreign, -1), userId: other },
    ] });
    const first = await data('limit=50');
    assert.equal(first.invoices.length, 50);
    assert.equal(first.pagination.total, 51);
    assert.ok(first.invoices.every((inv: {status:string}) => inv.status === 'PAID'));
    assert.equal(first.oldestOpenInvoice?.id, due, 'Oldest debt must survive the recent history limit');
    assert.equal(first.oldestOpenInvoice.amount, 4500);
    assert.equal(first.oldestOpenInvoice.transferPending, false);
    assert.deepEqual((await data('status=unpaid')).invoices, [first.oldestOpenInvoice]);
    assert.equal(first.oldestOpenInvoice.canSubmitProof, true);
    assert.equal(first.oldestOpenInvoice.canPayOnline, false, 'No supported online adapter is available');
    const second = await data('page=2&limit=50');
    assert.deepEqual(second.invoices, [first.oldestOpenInvoice]);
    assert.equal((await data('invoiceId=' + foreign)).invoices.length, 0);
    assert.equal((await data('invoiceId=' + due)).invoices[0].id, due);
    assert.equal((await get('limit=-1')).status, 400);
    assert.equal((await get('page=0')).status, 400);
    console.log('50 paid on page 1, oldest overdue 4500 pinned separately and accessible on page 2 or by id.');

    const link = await prepare(new NextRequest('http://localhost/api/customer/invoices/payment?invoiceId=' + due, { headers }));
    assert.equal(link.status, 200);
    const blockedToken = randomUUID();
    await db.invoice.createMany({ data: [
      { ...row(cancel, -3), status: 'CANCELLED', paymentToken: blockedToken }, { ...row(zero, -2), amount: 0 },
      row(tieB, -1), row(tieA, -1),
    ] });
    assert.equal((await data('status=paid')).oldestOpenInvoice.id, tieA);
    const closed = (await data('invoiceId=' + cancel)).invoices[0];
    assert.equal(closed.canPayOnline, false);
    assert.equal(closed.canSubmitProof, false);
    assert.equal((await send(cancel)).status, 400);
    const blockedRequest = new NextRequest('http://localhost/?token=' + blockedToken);
    const params = Promise.resolve({ token: blockedToken });
    assert.equal((await manual(blockedRequest)).status, 409);
    assert.equal((await manualLink(blockedRequest, { params })).status, 409);
    assert.equal((await checkout(blockedRequest, { params })).status, 409);
    console.log('Overdue checkout prepared. Cancelled bill declined on both proof links and checkout.');
    assert.equal((await send(foreign)).status, 404);
    assert.equal((await send(due, 4600)).status, 409);
    assert.equal(await db.manualPayment.count({where:{userId}}), 0);
    await db.paymentProof.create({ data: { invoiceId: tieB, username: userId, amount: 4500 } });
    const underReview = (await data('invoiceId=' + tieB)).invoices[0];
    assert.equal(underReview.canSubmitProof, false);
    assert.equal(underReview.transferPending, true);
    assert.equal((await send(tieB)).status, 409);
    await db.paymentAttempt.create({ data: { invoiceId: tieA, orderId: randomUUID(), gateway: 'lab', amount: 4500 } });
    assert.equal((await data()).oldestOpenInvoice.canSubmitProof, false);
    assert.equal((await send(tieA)).status, 409);
    console.log('Equal due dates ordered by id. Cancelled, stale amount, collector claim and active checkout excluded.');

    const codes = await Promise.all([send(due), send(due)]);
    assert.deepEqual(codes.map(r => r.status).sort(), [200, 409]);
    assert.equal(await db.manualPayment.count({where:{userId}}), 1);
    const pending = (await data('invoiceId=' + due)).invoices[0];
    assert.equal(pending.manualPaymentStatus, 'pending');
    assert.equal(pending.transferPending, true);
    assert.equal(pending.canPayOnline, false);
    assert.equal(pending.canSubmitProof, false);
    const claim = await db.manualPayment.findFirstOrThrow({where:{userId}});
    await db.invoice.updateMany({ where: {userId, status: { in: ['PENDING', 'OVERDUE'] }}, data:{status:'CANCELLED'} });
    assert.equal((await data()).oldestOpenInvoice, null);
    assert.equal((await send(claim.id, 4500, true)).status, 409);
    assert.equal((await db.manualPayment.findUniqueOrThrow({where:{id:claim.id}})).receiptImage, null);
    assert.equal((await readdir(dir, { recursive:true })).some(f => f.endsWith('.png')), false);
    console.log('Two simultaneous requests produced one claim. Cancelled before attachment left no proof or image.');
  } finally {
    await db.paymentAttempt.deleteMany({where:{invoiceId:tieA}});
    await db.paymentProof.deleteMany({where:{invoiceId:tieB}});
    await db.manualPayment.deleteMany({where:{userId}});
    await db.customerSession.deleteMany({where:{userId}});
    await db.invoice.deleteMany({where:{userId:{in:[userId,other]}}});
    await db.pppoeUser.deleteMany({where:{id:{in:[userId,other]}}});
    await db.pppoeProfile.deleteMany({where:{id:profileId}});
    await db.$disconnect();
    await rm(dir, { recursive:true, force:true });
  }
});
