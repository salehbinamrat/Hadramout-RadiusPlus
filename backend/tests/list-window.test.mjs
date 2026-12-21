import assert from 'node:assert/strict';
import test from 'node:test';
import {listWindow} from '../src/server/services/billing/list-window.ts';
const parse = s => listWindow(new URLSearchParams(s));
test('D15 invalid dates, months, partial ranges, negative and unbounded pages fail closed',()=>{
  for(const query of ['limit=0','limit=-50','limit=201','limit=3e2','page=0','page=3abc','month=2025-13',
    'startDate=2023-02-29&endDate=2023-03-01','startDate=2024-01-01','endDate=bad','due=invalid','after=unknown',
    'startDate=2026-02-02&endDate=2026-01-01','snapshot=123']) assert.equal(parse(query).ok,false,query);
  assert.equal(parse('startDate=2024-02-29&endDate=2024-03-01&limit=200&page=2').skip,200);
  assert.equal(parse('').limit,50);
});

import { counterDelta } from '../src/server/services/radius/counter-delta.ts';
test('D20 count only measured bytes and close Aden days at midnight', () => {
  const at = Date.parse('2026-10-20T21:00:00Z');
  const reading = (seconds, bytes) => ({at:at+seconds*1000,up:String(9007199254740993n+BigInt(bytes)),down:String(bytes)});
  const before=reading(-60,5), boundary=reading(0,25), after=reading(60,55);
  assert.equal(counterDelta(null,before).kind,'baseline');
  assert.deepEqual(counterDelta(before,boundary),{kind:'measured',day:'2026-10-20',up:20n,down:20n,seconds:60});
  assert.equal(counterDelta(boundary,after).day,'2026-10-21');
  assert.equal(counterDelta(boundary,after).up,30n);
  assert.equal(counterDelta(after,after).kind,'duplicate');
  assert.equal(counterDelta(after,before).kind,'duplicate');
  assert.equal(counterDelta(before,after).kind,'gap');
  assert.equal(counterDelta(after,reading(961,56)).kind,'gap');
  assert.equal(counterDelta(after,reading(61,0)).kind,'reset');
});
