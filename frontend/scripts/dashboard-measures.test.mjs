import test from 'node:test';
import assert from 'node:assert/strict';
import { addReading, reconciles, sessionSegments } from '../src/lib/dashboard-measures.ts';

const totals = { collected: 4800, paymentCount: 2, voucherSales: 1100, voucherCount: 4, missingPrices: 1 };
const payload = {
  totals, previous: totals, monthKey: '2026-12', timezone: 'Asia/Aden', currency: 'YER', voucherSalesAvailable: true,
  sites: [{name:'شبكة',...totals}], daily: [{date:'2026-12-01',...totals}],
};
test('both financial views match each independent amount and transaction count', () => {
  assert.equal(reconciles(payload, '2026-12'), true);
  assert.equal(reconciles(payload, '2026-11'), false);
  assert.equal(reconciles(null, '2026-12'), false);
  for (const key of Object.keys(totals)) {
    for (const type of ['daily','sites']) {
      const copy = structuredClone(payload);
      copy[type][0][key]++;
      assert.equal(reconciles(copy, '2026-12'), false, type + '.' + key);
    }
  }
  assert.equal(reconciles({...payload, daily:[{...totals,date:'2026-12-02'}]}, '2026-12'),false);
});
test('missing observations and hidden tabs break lines. A real zero is a sample', () => {
  let history = [];
  for (const [at,hotspot] of [[0,2],[30,0],[60,null],[90,1],[160,0],[160,5]]) {
    history = addReading(history,{at:at*1000,hotspot,pppoe:2,pppoeAccounts:1,hotspotAccounts:0});
  }
  assert.equal(history.length,5);
  assert.equal(history.at(-1).hotspot,5);
  assert.deepEqual(sessionSegments(history,'hotspot'),[[0,1],[3],[4]]);
  assert.deepEqual(sessionSegments(history,'pppoe'),[[0,1,2,3],[4]]);
  assert.equal(addReading(history,{...history[0],at:1}),history);
  assert.equal(addReading(history,{...history[0],at:1100000}).length,1);
});
