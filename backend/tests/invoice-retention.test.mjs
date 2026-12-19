import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isReconciledReversal } from '../src/server/finance/invoice-reversal.ts';
import { assertManualReferences, LedgerConflict } from '../src/server/finance/invoice-ledger-guard.ts';

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('M03: no issued invoice or payment history is deleted by invoice, registration or topup cleanup', () => {
  for (const path of ['invoices', 'admin/registrations/[id]', 'customer/topup-direct']) {
    assert.doesNotMatch(source('../src/app/api/' + path + '/route.ts'), /\.(?:invoice|payment|transaction)\.delete(?:Many)?\(/);
  }
  assert.doesNotMatch(source('../../frontend/src/app/admin/invoices/page.tsx'), /handleDeleteInvoice|invoiceApi\.delete/);
  for (const name of ['invoice_detail_screen', 'invoice_list_screen', 'invoice_tools']) {
    assert.doesNotMatch(source('../../mobile/admin_app/lib/features/invoices/' + name + '.dart'),
      /InvoiceTools\.delete|_api\.delete\('\/api\/invoices'/);
  }
});

test('M03: protected system references and legacy invoice numbers cannot be edited as manual journal rows', async () => {
  const tx = { invoice: { findFirst: async ({where}) => where.invoiceNumber.in.includes('older-bill') } };
  for (const reference of ['INV-123', '  rEv-123 ', 'topup-42', 'AUTO-RENEW-1', 'older-bill']) {
    await assert.rejects(assertManualReferences(tx, ['OTHER', reference]), LedgerConflict);
  }
  await assertManualReferences(tx, [null, 'OTHER']);
});

test('M03: only a balanced, documented reversal with an independent reviewer is reconciled', () => {
  const invoice = { status: 'CANCELLED', invoiceNumber: 'ABC', amount: 3000, invoiceType: 'TOPUP' };
  const payment = { id: 'p', invoiceId: 'i', invoice, status: 'reversed', amount: 3000 };
  const charge = { id: 't', reference: 'INV-ABC', type: 'INCOME', categoryId: 'c', amount: 3000, createdBy: 'x' };
  const info = { v: 1, kind: 'CASH_TOPUP_REVERSAL', actorId: 'x', reviewerId: 'y',
    invoiceId: 'i', paymentId: 'p', originalTransactionId: 't', reason: 'شحن بالخطأ' };
  const credit = { ...charge, id: 'r', reference: 'REV-ABC', amount: -3000, createdBy: 'y', notes: JSON.stringify(info) };
  assert.ok(isReconciledReversal(payment, [charge, credit]));
  for (const rows of [[charge], [credit], [charge, credit, credit], [charge, { ...credit, amount: -2999 }],
      [charge, { ...credit, notes: 'missing' }], [charge, { ...credit, notes: JSON.stringify({ ...info, reason: '' }) }],
      [charge, { ...credit, notes: JSON.stringify({ ...info, actorId: 'y' }) }]]) {
    assert.equal(isReconciledReversal(payment, rows), false);
  }
});
