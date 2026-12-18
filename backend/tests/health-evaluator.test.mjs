import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateNodeHealth,
  runBoundedConcurrency,
  AlertCooldownTracker,
} from '../src/server/network/health-evaluator.ts';

test('HealthEvaluator: classifies healthy, degraded, critical, and unreachable nodes accurately', () => {
  assert.equal(
    evaluateNodeHealth({ id: 'r1', name: 'RB1100', reachable: true, latencyMs: 18, packetLossPct: 0 }).severity,
    'healthy',
  );
  assert.equal(
    evaluateNodeHealth({ id: 'r2', name: 'Starlink-1', reachable: true, latencyMs: 160, packetLossPct: 2 }).severity,
    'degraded',
  );
  assert.equal(
    evaluateNodeHealth({ id: 'r3', name: 'Starlink-2', reachable: true, latencyMs: 350, packetLossPct: 25 }).severity,
    'critical',
  );
  assert.equal(
    evaluateNodeHealth({ id: 'r4', name: 'AP-East', reachable: false, latencyMs: null, packetLossPct: 100 }).severity,
    'unreachable',
  );
});

test('HealthEvaluator: runBoundedConcurrency preserves order and never exceeds concurrency limit', async () => {
  let active = 0;
  let maxActive = 0;
  const items = [1, 2, 3, 4, 5, 6, 7, 8];

  const out = await runBoundedConcurrency(items, 3, async (n) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
    return n * 10;
  });

  assert.deepEqual(out, [10, 20, 30, 40, 50, 60, 70, 80]);
  assert.ok(maxActive <= 3, `expected maxActive <= 3, got ${maxActive}`);
});

test('AlertCooldownTracker: suppresses duplicate alerts, escalates worse states, and emits recovery', () => {
  let clock = 1000;
  const tracker = new AlertCooldownTracker(60_000, () => clock);

  assert.equal(tracker.shouldNotify('nas-1', 'healthy'), 'suppress');
  assert.equal(tracker.shouldNotify('nas-1', 'degraded'), 'alert');
  // Duplicate degraded within cooldown is suppressed
  clock += 10_000;
  assert.equal(tracker.shouldNotify('nas-1', 'degraded'), 'suppress');
  // Escalation to unreachable fires immediately
  assert.equal(tracker.shouldNotify('nas-1', 'unreachable'), 'alert');
  // Recovery fires immediately once healthy again
  assert.equal(tracker.shouldNotify('nas-1', 'healthy'), 'recovery');
  assert.equal(tracker.shouldNotify('nas-1', 'healthy'), 'suppress');
});
