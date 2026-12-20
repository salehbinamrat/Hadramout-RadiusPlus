import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReportPage } from '../../backend/src/server/finance/admin-report.ts';
import { collectReportRows, isPartialReport, EXPORT_LIMITS, reportSummaryFields } from '../src/app/admin/laporan/report-pages.ts';

const page = (ids, cursor = null, total = 3) => ({
  rows: ids.map(id => ({ id })),
  summary: { total, totalAmount: total * 100 },
  meta: { limit: 2, nextCursor: cursor, truncated: ids.length !== total },
});

test('report page validation preserves legacy size and bounds invalid input', () => {
  const parse = text => parseReportPage(new URLSearchParams(text));
  assert.deepEqual(parse(''), { limit: 5000, after: null });
  assert.deepEqual(parse('limit=100&after=last-id'), { limit: 100, after: 'last-id' });
  for (const query of ['limit=0', 'limit=-3', 'limit=5001', 'limit=2.5', 'limit=bad', 'after=', 'after='+'x'.repeat(192)]) {
    assert.equal(parse(query), null, query);
  }
});

test('both exports always start at the first page even when previewing the last', async () => {
  for (const format of ['excel', 'pdf']) {
    const calls = [];
    const rows = await collectReportRows(page([1]), format, async (limit, after) => {
      calls.push([limit, after]);
      return after === null ? page([3, 2], 'second') : page([1]);
    });
    assert.deepEqual(calls, [[1000, null], [1000, 'second']]);
    assert.deepEqual(rows.map(r => r.id), [3, 2, 1]);
  }
});

test('never saves legacy partial results, incomplete pages, repeated cursors, or shifted totals', async () => {
  const legacy = { ...page([3]), meta: { limit: 5000, truncated: true } };
  assert.equal(isPartialReport(legacy), true);
  const unused = () => assert.fail('unexpected request');
  await assert.rejects(collectReportRows(legacy, 'excel', unused), /غير مكتملة/);
  const preview = page([3], 'preview');
  const changedSnapshot = { ...preview, meta: { ...preview.meta, snapshot: 'before' } };
  const latest = page([3, 2, 1]);
  latest.meta.snapshot = 'after';
  await assert.rejects(collectReportRows(changedSnapshot, 'excel', async () => latest), /تغيّرت/);
  for (const fragment of [
    page([3, 2]), page([3], 'same'), page([]), page([3], null, 1),
    { ...page([3, 2, 1]), summary: { total: 3, totalAmount: 200 } },
  ]) {
    await assert.rejects(collectReportRows(preview, 'excel', async () => fragment), /تغيّرت/);
  }
  for (const format of ['excel', 'pdf']) {
    await assert.rejects(collectReportRows(page([3], 'preview', EXPORT_LIMITS[format] + 1), format, unused), /أقصر/);
  }
});

test('snapshot exports restart at page one and refuse replaced, repeated, or short pages', async () => {
  const numeric = (page, limit, snapshot = 'same') => {
    const total = 1001;
    const start = (page - 1) * limit;
    return {
      rows: Array.from({ length: Math.min(total - start, limit) }, (_, i) => ({ id: start + i })),
      summary: { total, totalAmount: 100100 },
      meta: { page, limit, total, totalPages: Math.ceil(total / limit), snapshot, truncated: false,
        hasMore: page * limit < total },
    };
  };
  const preview = numeric(11, 100);
  const calls = [];
  const rows = await collectReportRows(preview, 'excel', async (limit, cursor, index) => {
    calls.push([limit, cursor, index]);
    return numeric(index, limit);
  });
  assert.deepEqual(calls, [[1000, null, 1], [1000, null, 2]]);
  assert.deepEqual(rows.map(r => r.id), Array.from({ length: 1001 }, (_, n) => n));
  for (const wrong of [numeric(2, 1000, 'different'), numeric(1, 1000), { ...numeric(2, 1000), rows: [] }]) {
    await assert.rejects(collectReportRows(preview, 'pdf', async (limit, _, index) =>
      index === 1 ? numeric(1, limit) : wrong), /تغيّرت/);
  }
});

test('only the payments export labels external receipts, excluding attempts and invoice cohort aliases', () => {
  const fields = (type, summary) => Object.fromEntries(reportSummaryFields(type, summary).map(f => [f.label, f.value]));
  for (const type of ['invoice', 'profile', 'installer']) {
    const summary = fields(type, { total: 2, collectedAmount: 6000, paidAmount: 6000 });
    assert.equal(summary['المدفوع (ر.ي)'], 6000);
    assert.ok(!('المقبوض الخارجي (ر.ي)' in summary));
  }
  const payment = fields('payment', {
    total: 3, totalAmount: 9000, collectedAmount: 3000, internalAmount: 3000, settledAmount: 6000,
  });
  assert.equal(payment['المقبوض الخارجي (ر.ي)'], 3000);
  assert.equal(payment['التسويات الداخلية (ر.ي)'], 3000);
  assert.equal(payment['إجمالي التسويات (ر.ي)'], 6000);
  assert.ok(!Object.values(payment).includes(9000));
});
