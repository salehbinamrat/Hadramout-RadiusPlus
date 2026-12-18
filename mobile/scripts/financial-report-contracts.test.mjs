import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('Static contract | admin report columns and nullable prices agree with V24 response names',()=>{
  const read = path => readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  const dart = read('mobile/admin_app/lib/features/reports/report_screens.dart');
  const response = read('backend/src/app/api/admin/laporan/route.ts');
  for(const field of ['رقم الفاتورة','اسم المشترك','النوع','طريقة الدفع','اسم المستخدم','مدفوع']) {
    assert.ok(response.includes("'"+field+"':"),field);
    assert.ok(dart.includes("v('"+field+"')"),field);
  }
  for(const field of ['collectedAmount','outstandingAmount']) {
    assert.ok(response.includes(field+':') && dart.includes("'"+field+"'"));
  }
  for(const key of ['sellingPrice','costPrice','resellerFee']) assert.ok(dart.includes("unitPrice('"+key+"')"));
  const report = read('backend/src/app/api/hotspot/agent-report/route.ts');
  for(const key of ['missingSalePrices','missingCosts','missingFees','missingStockCosts']) {
    assert.ok(report.includes(key) && dart.includes("'"+key+"'"));
  }
  assert.match(dart,/r\[key\] is num/);
  assert.ok(dart.includes("sum('unestablishedCount')"));
});
