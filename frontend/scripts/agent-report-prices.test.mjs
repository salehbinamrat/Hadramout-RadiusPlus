import test from 'node:test';
import assert from 'node:assert/strict';
import {priceGapNotice,unitPriceLabel} from '../src/lib/agent-report-prices.ts';

test('Agent reports keep a documented zero without inventing a price for mixed or incomplete snapshots',()=>{
  const format = n => n+' ر.ي';
  assert.equal(unitPriceLabel(0,format),'0 ر.ي');
  assert.equal(unitPriceLabel(500,format),'500 ر.ي');
  for(const value of [null,undefined,NaN]) assert.equal(unitPriceLabel(value,format),'غير موحّد أو غير موثّق');
  assert.equal(priceGapNotice([{missingFees:0}]),'');
  const warning = priceGapNotice([{missingFees:2,missingStockCosts:2},{missingFees:1,missingSalePrices:2}]);
  assert.match(warning,/عمولات \(3\)/);
  assert.match(warning,/تكاليف المخزون \(2\)/);
  assert.match(warning,/أسعار بيع \(2\)/);
  assert.ok(!warning.includes('(7)'));
});
