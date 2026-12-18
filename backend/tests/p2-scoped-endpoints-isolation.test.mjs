import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildOperatorScope,
  buildPppoeScopeWhere,
  intersectRouterScope,
} from '../src/server/auth/tenant-scope.ts';

const ROOT = resolve(process.cwd());

test('P2: buildPppoeScopeWhere isolates router owners, area managers, and denies unassigned operators', () => {
  const superAdmin = buildOperatorScope({ id: 'sa-1', role: 'SUPER_ADMIN', isActive: true });
  assert.deepEqual(buildPppoeScopeWhere(superAdmin), { allowed: true, where: {} });
  assert.deepEqual(buildPppoeScopeWhere(superAdmin, 'r-1'), { allowed: true, where: { routerId: 'r-1' } });

  const routerOwner = buildOperatorScope({
    id: 'op-1',
    role: 'ADMIN',
    isActive: true,
    collectorRouterIds: ['r-1', 'r-2'],
  });
  assert.deepEqual(buildPppoeScopeWhere(routerOwner), {
    allowed: true,
    where: { routerId: { in: ['r-1', 'r-2'] } },
  });
  assert.deepEqual(buildPppoeScopeWhere(routerOwner, 'r-1'), {
    allowed: true,
    where: { routerId: 'r-1' },
  });
  assert.equal(buildPppoeScopeWhere(routerOwner, 'r-999').allowed, false);
  assert.deepEqual(buildPppoeScopeWhere(routerOwner, 'r-999').where, { id: '__DENIED__' });

  const areaManager = buildOperatorScope({
    id: 'area-1',
    role: 'OPERATOR',
    isActive: true,
    areaId: 'branch-tarim',
    collectorRouterIds: [],
  });
  assert.deepEqual(buildPppoeScopeWhere(areaManager), {
    allowed: true,
    where: { areaId: 'branch-tarim' },
  });
  // Area-only manager cannot pivot to an explicit foreign routerId
  assert.equal(buildPppoeScopeWhere(areaManager, 'r-1').allowed, false);

  const unassigned = buildOperatorScope({
    id: 'op-empty',
    role: 'ADMIN',
    isActive: true,
    collectorRouterIds: [],
    areaId: null,
  });
  assert.equal(unassigned.isDenied, true);
  assert.equal(buildPppoeScopeWhere(unassigned).allowed, false);
  assert.equal(intersectRouterScope(unassigned, null, 'routerId').allowed, false);

  const inactive = buildOperatorScope({
    id: 'op-disabled',
    role: 'SUPER_ADMIN',
    isActive: false,
  });
  assert.equal(inactive.isDenied, true);
  assert.equal(buildPppoeScopeWhere(inactive).allowed, false);
});

test('P2: all 11 sensitive dashboard, session, invoice, agent, and voucher routes enforce resolveSessionOperatorScope', () => {
  const routes = [
    'backend/src/app/api/dashboard/analytics/route.ts',
    'backend/src/app/api/dashboard/revenue-trend/route.ts',
    'backend/src/app/api/dashboard/payment-activity/route.ts',
    'backend/src/app/api/dashboard/new-customers/route.ts',
    'backend/src/app/api/dashboard/traffic/route.ts',
    'backend/src/app/api/sessions/route.ts',
    'backend/src/app/api/sessions/disconnect/route.ts',
    'backend/src/app/api/invoices/route.ts',
    'backend/src/app/api/hotspot/agents/route.ts',
    'backend/src/app/api/hotspot/voucher/[id]/route.ts',
    'backend/src/app/api/hotspot/voucher/bulk-delete/route.ts',
  ];

  for (const rel of routes) {
    const src = readFileSync(resolve(ROOT, rel), 'utf8');
    assert.match(
      src,
      /resolveSessionOperatorScope/,
      `${rel} must resolve OperatorScope from the authenticated session`,
    );
    assert.match(
      src,
      /operatorScope\.isDenied/,
      `${rel} must fail closed when operatorScope.isDenied is true`,
    );
  }
});

test('P2: dashboard sub-routes use Asia/Aden period logic and do not leak raw error.message', () => {
  const traffic = readFileSync(resolve(ROOT, 'backend/src/app/api/dashboard/traffic/route.ts'), 'utf8');
  assert.doesNotMatch(traffic, /details:\s*error\.message/, 'traffic route must not leak raw error.message');

  const analytics = readFileSync(resolve(ROOT, 'backend/src/app/api/dashboard/analytics/route.ts'), 'utf8');
  assert.match(analytics, /ADEN_OFFSET_MS/, 'analytics must anchor month/day buckets to Asia/Aden');
  assert.doesNotMatch(analytics, /error:\s*error\.message/, 'analytics must not leak raw error.message');

  const newCustomers = readFileSync(resolve(ROOT, 'backend/src/app/api/dashboard/new-customers/route.ts'), 'utf8');
  assert.match(newCustomers, /parseAdenMonthRange/, 'new-customers must validate month with parseAdenMonthRange');

  const disconnect = readFileSync(resolve(ROOT, 'backend/src/app/api/sessions/disconnect/route.ts'), 'utf8');
  assert.match(disconnect, /allowedNasIps/, 'sessions/disconnect must validate target NAS IP against allowedNasIps');
  assert.doesNotMatch(disconnect, /details:\s*error\.message/, 'sessions/disconnect must not leak raw error.message');
});
