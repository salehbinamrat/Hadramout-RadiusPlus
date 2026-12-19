/**
 * Timezone Utility Tests
 *
 * Tests that timezone functions produce correct results for:
 * - Asia/Aden (UTC+3)
 * - UTC
 * - Company timezone (dynamic)
 *
 * Run with: npx tsx tests/timezone.test.ts
 */
import { mock } from 'node:test';
import { relativeWIB, nowWIB, formatWIB, parseDateAsWIB, isExpiredWIB, daysUntilExpiry, startOfDayWIBtoUTC, endOfDayWIBtoUTC, getCurrentTimezone, setCurrentTimezone, getTimezoneOffsetMs } from '../src/lib/timezone';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

function assertApprox(actual: number, expected: number, tolerance: number, message: string) {
  const diff = Math.abs(actual - expected);
  assert(diff <= tolerance, `${message} (expected ~${expected}, got ${actual}, diff=${diff})`);
}

async function testNowWIB() {
  console.log('\n--- Test: nowWIB() ---');

  const now = nowWIB();
  const realNow = Date.now();
  // The storage contract is a real UTC instant, not a shifted wall clock.
  assertApprox(now.getTime(), realNow, 1000, 'nowWIB() returns true UTC');

  // Should be a valid Date
  assert(!isNaN(now.getTime()), 'nowWIB() returns valid Date');
}

async function testParseDateAsWIB() {
  console.log('\n--- Test: parseDateAsWIB() ---');

  // Date-only string → midnight WIB
  const d1 = parseDateAsWIB('2026-01-15');
  assert(d1.getUTCFullYear() === 2026, 'Year is 2026');
  assert(d1.getUTCMonth() === 0, 'Month is January (0)');
  assert(d1.getUTCDate() === 14, 'Aden midnight is on the previous UTC day');
  assert(d1.getUTCHours() === 21, 'Aden midnight is 21:00 UTC');
  assert(d1.getUTCMinutes() === 0, 'Minute is 0');

  // DateTime string without timezone → treated as WIB
  const d2 = parseDateAsWIB('2026-01-15T10:30:00');
  assert(d2.getUTCHours() === 7, 'Aden 10:30 is 07:30 UTC');
  assert(d2.getUTCMinutes() === 30, 'Minute is 30');

  // DateTime with Z → already UTC
  const d3 = parseDateAsWIB('2026-01-15T10:30:00Z');
  assert(d3.getUTCHours() === 10, 'Hour is 10 (already UTC)');
}

async function testFormatWIB() {
  console.log('\n--- Test: formatWIB() ---');

  // Format a known date
  const d = new Date('2026-01-15T10:30:00.000Z'); // WIB values in UTC
  const formatted = formatWIB(d, 'yyyy-MM-dd HH:mm');
  assert(formatWIB(d, 'EEEE d MMMM yyyy HH:mm') === 'الخميس 15 يناير 2026 13:30', 'Arabic month and weekday in Aden');
  assert(formatWIB('2026-01-31T21:00:00Z', 'EEEE d MMMM HH:mm') === 'الأحد 1 فبراير 00:00', 'Arabic date crosses midnight in Aden');
  assert(formatted === '2026-01-15 13:30', `formatWIB returns correct format (got: ${formatted})`);

  // Null/undefined → '-'
  assert(formatWIB(null) === '-', 'formatWIB(null) returns "-"');
  assert(formatWIB(undefined) === '-', 'formatWIB(undefined) returns "-"');
}

async function testIsExpiredWIB() {
  console.log('\n--- Test: isExpiredWIB() ---');

  // Past date → expired
  const past = new Date(Date.now() - 24 * 60 * 60 * 1000); // 1 day ago
  assert(isExpiredWIB(past) === true, 'Past date is expired');

  // Future date → not expired
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000); // 1 day from now
  assert(isExpiredWIB(future) === false, 'Future date is not expired');

  // Null → false
  assert(isExpiredWIB(null) === false, 'Null date is not expired');
}

async function testDaysUntilExpiry() {
  console.log('\n--- Test: daysUntilExpiry() ---');

  // Freeze both reads. Crossing a millisecond between reads changes the floor.
  const anchor = Date.parse('2026-12-01T21:00:00Z');
  const day = 86_400_000;
  mock.timers.enable({ apis: ['Date'], now: anchor });
  try {
    for (const [delta, expected] of [
      [7 * day, 7], [7 * day - 1, 6], [0, 0], [-1, -1],
      [-3 * day, -3], [-3 * day - 1, -4],
    ]) {
      assert(daysUntilExpiry(new Date(anchor + delta)) === expected,
        'daysUntilExpiry at offset ' + delta + ' ms returns ' + expected);
    }
    assert(daysUntilExpiry(null) === null && daysUntilExpiry('invalid') === null, 'Reject unavailable dates');
    assert(relativeWIB(new Date(anchor - 1200000)) === 'قبل 20 دقيقة', 'Arabic relative past with Latin digits');
    assert(relativeWIB(new Date(anchor + 3600000)) === 'خلال ساعة واحدة', 'Arabic relative future');
    assert(relativeWIB(new Date(anchor)) === 'الآن', 'Arabic now');
  } finally {
    mock.timers.reset();
  }
}

async function testStartAndEndOfDay() {
  console.log('\n--- Test: startOfDayWIBtoUTC / endOfDayWIBtoUTC ---');

  const date = new Date('2026-06-15T14:30:00.000Z'); // WIB values in UTC
  const start = startOfDayWIBtoUTC(date);
  const end = endOfDayWIBtoUTC(date);

  assert(start.toISOString() === '2026-06-14T21:00:00.000Z', 'Aden day starts at 21:00 UTC on the previous day');
  assert(end.toISOString() === '2026-06-15T20:59:59.999Z', 'Aden day ends at 20:59:59.999 UTC');
  assert(end.getTime() - start.getTime() === 86400000 - 1, 'Full 24-hour local day');
  assert(formatWIB(start, 'yyyy-MM-dd HH:mm') === '2026-06-15 00:00', 'Round-trip local midnight');
}

async function testTimezoneSwitching() {
  console.log('\n--- Test: Timezone Switching ---');

  // Default timezone
  const defaultTz = getCurrentTimezone();
  assert(defaultTz === 'Asia/Aden', `Default timezone is Asia/Aden (got: ${defaultTz})`);
  assert(getTimezoneOffsetMs() === 3 * 3600000, 'Aden offset is +3h');

  for(const candidate of ['UTC','Asia/Aden','Asia/Tokyo']) {
    setCurrentTimezone(candidate);
    assert(getCurrentTimezone()==='Asia/Aden','Business timezone remains Asia/Aden');
    assert(getTimezoneOffsetMs()===10800000,'Aden offset is always +3h');
  }
}

async function main() {
  console.log('═══════════════════════════════════════════════════════════');
  console.log('  Timezone Utility Tests');
  console.log('═══════════════════════════════════════════════════════════');

  try {
    await testNowWIB();
    await testParseDateAsWIB();
    await testFormatWIB();
    await testIsExpiredWIB();
    await testDaysUntilExpiry();
    await testStartAndEndOfDay();
    await testTimezoneSwitching();
  } catch (err) {
    console.error('Test error:', err);
    failed++;
  }

  // Reset to the project's approved default.
  setCurrentTimezone('Asia/Aden');

  console.log('\n═══════════════════════════════════════════════════════════');
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log('═══════════════════════════════════════════════════════════');

  process.exit(failed > 0 ? 1 : 0);
}

main().catch(e => {
  console.error('Fatal:', e);
  process.exit(1);
});
