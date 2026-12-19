import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReportPage } from '../../backend/src/server/finance/admin-report.ts';
import { collectReportRows, isPartialReport, EXPORT_LIMITS } from '../src/app/admin/laporan/report-pages.ts';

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
