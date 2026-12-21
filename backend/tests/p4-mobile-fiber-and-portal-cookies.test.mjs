import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(process.cwd());
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(repoRoot, rel));

test('Dedicated Flutter Fiber/OLT/GenieACS screens are deleted', () => {
  assert.equal(exists('mobile/admin_app/lib/features/olt'), false);
  assert.equal(exists('mobile/admin_app/lib/features/olt_alerts'), false);
  assert.equal(exists('mobile/admin_app/lib/features/resources/olt_resources.dart'), false);
  assert.equal(exists('mobile/admin_app/lib/features/resources/genieacs_resources.dart'), false);
  assert.equal(exists('mobile/technician_app/lib/features/genieacs'), false);
  assert.doesNotMatch(read('mobile/admin_app/lib/features/reports/report_screens.dart'), /class FiberTraceScreen|\/api\/network\/(?:trace|cores)/);
});

test('Flutter Admin and Technician menus contain no Fiber/OLT/ODC/ODP/GenieACS options', () => {
  const moreMenu = read('mobile/admin_app/lib/features/more/more_menu_screen.dart');
  const netHub = read('mobile/admin_app/lib/features/network_hub/network_hub_screen.dart');
  const dashboard = read('mobile/admin_app/lib/features/dashboard/dashboard_screen.dart');
  const techMenu = read('mobile/technician_app/lib/features/menu/menu_screen.dart');
  const ticketTools = read('mobile/admin_app/lib/features/tickets/ticket_tools.dart');

  for (const label of ["'Status OLT'", "'Data OLT'", "'Alert OLT'", "'GenieACS'", "'ODC'", "'ODP'", "'OTB'", "'Kabel Fiber'", "'Core Fiber'", "'Trace Fiber'"]) {
    assert.ok(!moreMenu.includes(label), `more_menu_screen.dart still contains ${label}`);
  }
  assert.doesNotMatch(netHub, /OltStatusScreen|OltAlertScreen|GenieacsScreen/);
  assert.doesNotMatch(dashboard, /OltStatusScreen|OLT \/ ONU/);
  assert.doesNotMatch(techMenu, /GenieacsScreen|GenieACS/);
  assert.doesNotMatch(ticketTools, /FieldSpec\('oltId'|FieldSpec\('odcId'|FieldSpec\('odpId'/);
});

test('Customer and Agent portal login/logout routes wire HttpOnly session cookies', () => {
  const custLogin = read('backend/src/app/api/customer/auth/login/route.ts');
  const custLogout = read('backend/src/app/api/customer/auth/logout/route.ts');
  const agentLogout = read('backend/src/app/api/agent/logout/route.ts');

  assert.match(custLogin, /buildPortalSetCookieHeader\('customer', token\)/);
  assert.match(custLogout, /extractPortalToken\('customer', request\.headers\)/);
  assert.match(custLogout, /buildPortalClearCookieHeader\('customer'\)/);
  assert.match(agentLogout, /buildPortalClearCookieHeader\('agent', true\)/);
});
