import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import {
  buildOperatorScope,
  canAccessRouter,
  canAccessArea,
  intersectRouterScope,
  sanitizeCsvCell,
  createDeniedScope,
} from '../src/server/auth/tenant-scope.ts';

test('Order 02 P0: active SUPER_ADMIN receives global scope', () => {
  const scope = buildOperatorScope({
    id: 'sa-1',
    username: 'root',
    role: 'SUPER_ADMIN',
    isActive: true,
  });
  assert.equal(scope.isGlobal, true);
  assert.equal(scope.isDenied, false);
  assert.equal(scope.allowedRouterIds, null);
  assert.equal(canAccessRouter(scope, 'any-router'), true);
  assert.equal(canAccessArea(scope, 'any-area'), true);
  assert.deepEqual(intersectRouterScope(scope, null), { allowed: true, where: {} });
  assert.deepEqual(intersectRouterScope(scope, 'r-9'), { allowed: true, where: { routerId: 'r-9' } });
});

test('Order 02 P0: inactive SUPER_ADMIN fails closed (denied)', () => {
  const scope = buildOperatorScope({
    id: 'sa-disabled',
    role: 'SUPER_ADMIN',
    isActive: false,
  });
  assert.equal(scope.isGlobal, false);
  assert.equal(scope.isDenied, true);
  assert.deepEqual(scope.allowedRouterIds, []);
  assert.equal(canAccessRouter(scope, 'r-1'), false);
  assert.equal(intersectRouterScope(scope, 'r-1').allowed, false);
});

test('Order 02 P0: unscoped VIEWER or ADMIN never fails open to global', () => {
  const viewer = buildOperatorScope({ id: 'v-1', role: 'VIEWER', isActive: true });
  assert.equal(viewer.isGlobal, false);
  assert.equal(viewer.isDenied, true);
  assert.deepEqual(viewer.allowedRouterIds, []);
  assert.equal(canAccessRouter(viewer, 'r-1'), false);
  assert.equal(intersectRouterScope(viewer, null).allowed, false);

  const bareAdmin = buildOperatorScope({ id: 'a-1', role: 'ADMIN', isActive: true });
  assert.equal(bareAdmin.isGlobal, false);
  assert.equal(bareAdmin.isDenied, true);
  assert.equal(canAccessRouter(bareAdmin, 'r-1'), false);
});

test('Order 02 P0: area-only ADMIN cannot widen to unrestricted router access', () => {
  const areaAdmin = buildOperatorScope({
    id: 'a-area',
    role: 'ADMIN',
    isActive: true,
    areaId: 'area-tarim',
    collectorRouterIds: null,
  });
  assert.equal(areaAdmin.isGlobal, false);
  assert.equal(areaAdmin.isDenied, false);
  assert.deepEqual(areaAdmin.allowedRouterIds, []);
  assert.equal(canAccessArea(areaAdmin, 'area-tarim'), true);
  assert.equal(canAccessArea(areaAdmin, 'area-seiyun'), false);
  assert.equal(canAccessRouter(areaAdmin, 'r-any'), false);
  assert.deepEqual(intersectRouterScope(areaAdmin, null), {
    allowed: false,
    where: { routerId: '__DENIED__' },
  });
});

test('Order 02 P0: multi-router scoped operator is strictly confined to assigned routers', () => {
  const owner = buildOperatorScope({
    id: 'owner-1',
    role: 'ADMIN',
    isActive: true,
    collectorRouterIds: JSON.stringify(['r-1', 'r-2', 'r-1']),
  });
  assert.equal(owner.isGlobal, false);
  assert.equal(owner.isDenied, false);
  assert.deepEqual(owner.allowedRouterIds, ['r-1', 'r-2']);
  assert.equal(canAccessRouter(owner, 'r-1'), true);
  assert.equal(canAccessRouter(owner, 'r-2'), true);
  assert.equal(canAccessRouter(owner, 'r-3'), false);
  assert.equal(canAccessRouter(owner, null), false);

  assert.deepEqual(intersectRouterScope(owner, null), {
    allowed: true,
    where: { routerId: { in: ['r-1', 'r-2'] } },
  });
  assert.deepEqual(intersectRouterScope(owner, 'r-2'), {
    allowed: true,
    where: { routerId: 'r-2' },
  });
  assert.deepEqual(intersectRouterScope(owner, 'r-3'), {
    allowed: false,
    where: { routerId: '__DENIED__' },
  });
});

test('Order 02 P0: CSV formula injection sanitization prefixes dangerous leading characters', () => {
  assert.equal(sanitizeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"` );
  assert.equal(sanitizeCsvCell('+1+2'), `"'` + `+1+2"`);
  assert.equal(sanitizeCsvCell('-SUM(A1:A2)'), `"'-SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('@HYPERLINK("http://evil")'), `"'@HYPERLINK(""http://evil"")"`);
  assert.equal(sanitizeCsvCell('\t=1+1'), `"'\t=1+1"`);
  assert.equal(sanitizeCsvCell('NORMAL-CODE-123'), `"NORMAL-CODE-123"`);
  assert.equal(sanitizeCsvCell(null), `""`);
});

test('Order 02 P0: resolve-operator-scope fails closed and routers GET redacts secrets', () => {
  const resolveSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/server/auth/resolve-operator-scope.ts'),
    'utf-8',
  );
  assert.match(resolveSrc, /isActive:\s*true/);
  assert.match(resolveSrc, /dbUser\.isActive === false/);
  assert.match(resolveSrc, /createDeniedScope/);
  assert.doesNotMatch(resolveSrc, /Fall back to session identity/);

  const routersSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/app/api/network/routers/route.ts'),
    'utf-8',
  );
  assert.match(routersSrc, /\{\s*secret,\s*password,\s*\.\.\.router\s*\}/);
  assert.match(routersSrc, /\{\s*apiPassword,\s*nasSecret,\s*resolvedPassword,\s*\.\.\.safeClient\s*\}/);
  assert.match(routersSrc, /allowedVpnIds/);

  const denied = createDeniedScope('u-x', 'ADMIN');
  assert.equal(denied.isDenied, true);
  assert.equal(denied.isGlobal, false);
});
