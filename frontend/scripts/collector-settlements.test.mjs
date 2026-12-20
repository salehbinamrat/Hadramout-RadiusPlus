import test from 'node:test';
import assert from 'node:assert/strict';
import { validCalendarDay, validSettlementDay, validSettlementRange, formatSettlementInstant } from '../src/lib/collector-settlements-display.ts';
import { createMonitorRequestGate } from '../src/lib/monitor-request-gate.ts';
import { readSettlementDay, readSettlementRange, validSettlementCalendarDay } from '../../backend/src/server/collector-settlement-dates.ts';
const day='2026-12-08', from='2026-12-01';
const summary={invoice_count:1,total_amount:100,cash_amount:0,transfer_amount:0,discount_amount:100};
const invoice={id:'i',invoiceNumber:'INV',amount:100,paymentMethod:'discount',customerName:null,customerUsername:'u',paidAt:'2026-12-07T21:01:00Z'};
const daily={date:day,summary,invoices:[invoice],confirmation:null};
const row={date:day,...summary,confirmed_by:null,confirmed_at:null};
test('daily response is complete and has unique invoice identities',()=>{
  assert.equal(validSettlementDay(daily,day),true);
  assert.equal(validSettlementDay({...daily,summary:{...summary,invoice_count:0,total_amount:0,discount_amount:0},invoices:[]},day),true);
  assert.equal(validSettlementDay({...daily,invoices:[]},day),false);
  assert.equal(validSettlementDay({...daily,summary:{...summary,invoice_count:2},invoices:[invoice,invoice]},day),false);
  assert.equal(validSettlementDay({...daily,summary:{...summary,invoice_count:2},invoices:[invoice,{...invoice,id:'i2'}]},day),true);
  assert.equal(validSettlementDay({...daily,invoices:[{...invoice,id:''}]},day),false);
  assert.equal(validSettlementDay(daily,from),false);
});
test('confirmations must contain both a name and a valid instant',()=>{
  assert.equal(validSettlementDay({...daily,confirmation:{confirmed_by:'Admin',confirmed_at:invoice.paidAt}},day),true);
  for(const bad of [{confirmed_by:'',confirmed_at:invoice.paidAt},{confirmed_by:'Admin',confirmed_at:'invalid'},{confirmed_by:null,confirmed_at:invoice.paidAt}])assert.equal(validSettlementDay({...daily,confirmation:bad},day),false);
  assert.equal(validSettlementRange({rows:[row]},from,day),true);
  assert.equal(validSettlementRange({rows:[{...row,confirmed_by:'Admin',confirmed_at:invoice.paidAt}]},from,day),true);
  assert.equal(validSettlementRange({rows:[{...row,confirmed_by:'Admin'}]},from,day),false);
  assert.equal(validSettlementRange({rows:[{...row,confirmed_at:invoice.paidAt}]},from,day),false);
  assert.equal(validSettlementRange({rows:[row,row]},from,day),false);
});
test('request generations reject late daily and expanded-detail replies independently',async()=>{
  const dailyGate=createMonitorRequestGate(),rangeGate=createMonitorRequestGate(),detailGate=createMonitorRequestGate();
  const old=dailyGate.begin(),range=rangeGate.begin(),detail=detailGate.begin();
  let resolveOld;
  const oldReply=new Promise(r=>{resolveOld=r;});
  let shown='';
  const pending=oldReply.then(()=>{if(dailyGate.current(old))shown='old';assert.equal(dailyGate.finish(old),false);});
  const fresh=dailyGate.begin();
  if(dailyGate.current(fresh))shown='new';
  assert.equal(dailyGate.finish(fresh),true);
  detailGate.invalidate();
  assert.equal(detailGate.current(detail),false);
  assert.equal(rangeGate.current(range),true);
  resolveOld();await pending;
  assert.equal(shown,'new');
});
test('server and client calendar policies agree, including invalid and repeated dates',()=>{
  for(const v of ['2024-02-29','2026-02-29',day,'2026-13-01','','2026-1-1',null])assert.equal(validCalendarDay(v),validSettlementCalendarDay(v));
  assert.deepEqual(readSettlementDay(new URLSearchParams()),{ok:true,day:null});
  assert.deepEqual(readSettlementDay(new URLSearchParams('date='+day+'&date='+from)),{ok:false});
  assert.equal(readSettlementRange(new URLSearchParams('date_from='+day+'&date_to='+from)),null);
  assert.deepEqual(readSettlementRange(new URLSearchParams('date_from='+from+'&date_to='+day)),{dateFrom:from,dateTo:day});
  assert.match(formatSettlementInstant(invoice.paidAt,'Asia/Aden'),/8/);
});

import { confirmationBody } from '../src/app/admin/collector-settlements/confirmation.ts';
test('confirm and undo send the selected invoice identities, count and reviewed amount only', () => {
  const other = { id: 'other', amount: 75 };
  assert.deepEqual(confirmationBody([invoice, other], true), {
    invoiceIds: ['i', 'other'], confirm: true, expectedCount: 2, expectedAmount: 175,
  });
  assert.deepEqual(confirmationBody([other], false), {
    invoiceIds: ['other'], confirm: false, expectedCount: 1, expectedAmount: 75,
  });
  for (const bad of [[], [invoice,invoice], [{id:'x',amount:'100'}], [{id:'x',amount:NaN}]]) {
    assert.throws(() => confirmationBody(bad, true));
  }
});
