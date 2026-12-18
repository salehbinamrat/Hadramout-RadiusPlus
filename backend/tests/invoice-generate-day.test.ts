/**
 * POSTPAID invoice generation day: the cron raises monthly bills on the 1st only.
 *
 * Run with: npx tsx tests/invoice-generate-day.test.ts
 */
import { isPostpaidGenerateDay } from '../src/server/services/billing/invoice-schedule';

let passed = 0;
let failed = 0;
function eq<T>(actual: T, expected: T, message: string) {
  if (actual === expected) { console.log(`  PASS: ${message}`); passed++; }
  else { console.error(`  FAIL: ${message} (expected ${String(expected)}, got ${String(actual)})`); failed++; }
}

/** The given Aden date and hour as an instant, the way the app stores dates. */
const wib = (y: number, m: number, d: number, hour = 7) => new Date(Date.UTC(y, m - 1, d, hour - 3, 0, 0));

eq(isPostpaidGenerateDay(wib(2026, 12, 1, 7)), true, '1 Dec 07:00 Aden (cron time) is a generate day');
eq(isPostpaidGenerateDay(wib(2026, 12, 1, 0)), true, '1 Dec 00:00 Aden is a generate day');
eq(isPostpaidGenerateDay(wib(2026, 12, 1, 23)), true, '1 Dec 23:00 Aden is a generate day');
eq(isPostpaidGenerateDay(wib(2026, 12, 2, 7)), false, '2 Dec is not');
eq(isPostpaidGenerateDay(wib(2026, 11, 30, 23)), false, '30 Nov 23:00 Aden is not (that is 20:00Z on the same date)');
eq(isPostpaidGenerateDay(wib(2026, 12, 15, 7)), false, '15 Dec is not');
eq(isPostpaidGenerateDay(new Date(Date.UTC(2026, 11, 1, 21, 0, 0))), false, '1 Dec 21:00Z is already 2 Dec in Aden');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
