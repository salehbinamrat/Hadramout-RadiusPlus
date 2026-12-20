import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('Static contract | admin report columns and nullable prices agree with V24 response names',()=>{
  const read = path => readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  const dart = read('mobile/admin_app/lib/features/reports/report_screens.dart');
  const route = read('backend/src/app/api/admin/laporan/route.ts');
  assert.ok(route.includes("from '@/server/finance/laporan'"));
  assert.ok(route.includes('await readLaporan(prisma, operatorScope,'));
  const response = read('backend/src/server/finance/laporan.ts');
  for(const field of ['رقم الفاتورة','اسم المشترك','النوع','طريقة الدفع','اسم المستخدم','مدفوع','الفني المركّب','السعر (ر.ي)','المعلّقة (ر.ي)','المتأخرات (ر.ي)']) {
    assert.ok(response.includes("'"+field+"':"),field);
    assert.ok(dart.includes("v('"+field+"')"),field);
  }
  assert.ok(response.includes('summary.collectedAmount = summary.paidAmount'));
  assert.ok(response.includes('summary.outstandingAmount = integer(summary.pendingAmount + summary.overdueAmount)'));
  for(const field of ['collectedAmount','internalAmount','settledAmount','outstandingAmount','pendingAmount','overdueAmount']) {
    assert.ok(dart.includes("numOf(s, '"+field+"')"), field);
  }
  assert.ok(dart.includes("v('نوع الحركة')"));
  assert.ok(dart.includes("label: 'المقبوض الخارجي'"));
  assert.ok(dart.includes("label: 'قيمة الفواتير المدفوعة'"));
  assert.ok(response.includes("price == null ? 'غير مثبت' : money(price)"));
  assert.ok(response.includes('u.snapshot_monthly_price AS profilePrice'));
  assert.ok(response.includes('i.issued_profile_price'));
  assert.ok(response.includes('expected !== snapshot'));
  assert.ok(dart.includes("if (snapshot != null) 'snapshot': snapshot"));
  assert.ok(dart.includes("meta['truncated'] != false"));
  assert.ok(dart.includes('final res = await _readPage(page, limit, snapshot)'));
  assert.ok(dart.includes('request != _request'));
  for(const key of ['sellingPrice','costPrice','resellerFee']) assert.ok(dart.includes("unitPrice('"+key+"')"));
  const report = read('backend/src/app/api/hotspot/agent-report/route.ts');
  for(const key of ['missingSalePrices','missingCosts','missingFees','missingStockCosts']) {
    assert.ok(report.includes(key) && dart.includes("'"+key+"'"));
  }
  assert.match(dart,/r\[key\] is num/);
  assert.ok(dart.includes("sum('unestablishedCount')"));
});
