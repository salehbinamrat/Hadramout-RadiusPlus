import assert from 'node:assert/strict';
import test from 'node:test';
import { staffAccess } from '../src/app/admin/management/staff-access.ts';

const templates = { VIEWER: ['customers.view'], FINANCE: ['invoices.view'] };
const form = { role: 'VIEWER', areaId: 'north', permissions: null };
const staff = { ...form, permissions: ['reports.view'], effective: ['reports.view'] };
const body = (changes, current = staff) => JSON.parse(JSON.stringify(
  staffAccess({ ...form, ...changes }, current, templates).fields,
));

test('creating office staff displays inherited grants and never interprets clearing all as inheritance', () => {
  assert.deepEqual(staffAccess(form, null, templates).selected, templates.VIEWER);
  assert.deepEqual(body({}, null), {role:'VIEWER',areaId:'north'});
  assert.deepEqual(body({permissions:['reports.view']}, null), {role:'VIEWER',areaId:'north',permissions:['reports.view']});
  assert.equal(body({permissions:[]}, null), null);
  assert.equal(body({permissions:[]}), null);
});

test('unchanged templates and custom grants stay untouched, including a round trip through the original role', () => {
  assert.deepEqual(body({}), {});
  assert.deepEqual(body({permissions:staff.effective}), {});
  assert.deepEqual(body({}, {...staff, permissions:[], effective:templates.VIEWER}), {});
  assert.deepEqual(body({role:'FINANCE'}), {role:'FINANCE'});
  assert.deepEqual(body({role:'FINANCE', permissions:['reports.view']}), {role:'FINANCE', permissions:['reports.view']});
  assert.deepEqual(staffAccess(form, staff, templates).selected, staff.effective);
  assert.equal(staffAccess(form, staff, templates).custom, true);
});

test('assignment changes only send the selected branch, and hidden super-admin controls never override grants or area', () => {
  assert.deepEqual(body({areaId:'south'}), {areaId:'south'});
  assert.deepEqual(body({areaId:''}), {areaId:null});
  assert.deepEqual(body({role:'SUPER_ADMIN',areaId:'south',permissions:['reports.view']}), {role:'SUPER_ADMIN'});
});
