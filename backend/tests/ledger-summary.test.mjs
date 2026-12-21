import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerSummary } from '../src/server/finance/ledger-summary.ts';

const rows = [
  ['cat-income-pppoe', 2200], ['cat-income-hotspot', 800], ['cat-income-instalasi', 500],
].map(([categoryId, amount]) => ({categoryId, amount, type:'INCOME'}));

test('D02 fixed IDs survive renamed categories and never double-count a different label', () => {
  const stats = ledgerSummary(rows, new Map([['cat-income-pppoe','رسوم التركيب']]));
  assert.deepEqual([stats.pppoeIncome, stats.hotspotIncome, stats.installIncome, stats.totalIncome], [2200,800,500,3500]);
  assert.equal(stats.otherCount,0);
});
test('D02 D11 old receipt categories and unrelated income reconcile in both aggregates and export',()=>{
  const extra={type:'INCOME',categoryId:'legacy',amount:50};
  const other={type:'INCOME',categoryId:'unknown',amount:70};
  const expense={type:'EXPENSE',categoryId:'legacy',amount:40};
  const labels=new Map([['legacy','سداد الاشتراكات']]);
  const summary=ledgerSummary([...rows,{...extra,count:2,amount:100},other,expense],labels);
  assert.deepEqual(summary,ledgerSummary([...rows,extra,extra,other,expense],labels));
  assert.equal(summary.balance,3630);
  assert.equal(summary.otherIncome,70);
  assert.equal(summary.pppoeCount,3);
  assert.equal(summary.pppoeIncome+summary.hotspotIncome+summary.installIncome+summary.otherIncome,summary.totalIncome);
});

test('D01 changing an id or amount with identical count prevents deletion',async()=>{
  const {inspectManualRows,deleteManualLedgerRows,LedgerConflict}=await import('../src/server/finance/invoice-ledger-guard.ts');
  const row={id:'a',amount:40,updatedAt:new Date(),reference:null,type:'INCOME'};
  let writes=0;
  const tx={transaction:{findMany:async()=>[row],deleteMany:async()=>{writes++;return {count:1}}}};
  const db={$transaction:run=>run(tx)};
  const {revision}=await inspectManualRows(tx,{});
  row.id='b';
  await assert.rejects(deleteManualLedgerRows(db,{},1,revision),LedgerConflict);
  row.id='a';row.amount=50;
  await assert.rejects(deleteManualLedgerRows(db,{},1,revision),LedgerConflict);
  assert.equal(writes,0);
  row.amount=40;
  await deleteManualLedgerRows(db,{},1,revision);
  assert.equal(writes,1);
});
