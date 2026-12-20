import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {dirname, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const mobile = fileURLToPath(new URL('..', import.meta.url));
const read = path => readFileSync(path, 'utf8');
const api = resolve(mobile, '../backend/src/app/api');
const disabled = [];
function discover(directory) {
  for (const item of readdirSync(directory, {withFileTypes:true})) {
    const path = resolve(directory, item.name);
    if (item.isDirectory()) discover(path);
    else if (item.name === 'route.ts') {
      const code = read(path);
      if (code.includes('DISABLED_RESPONSE') && /status:\s*410/.test(code)) {
        disabled.push('/api/' + relative(api,directory).split('[')[0].replaceAll('\\','/'));
      }
    }
  }
}
discover(api);

// Only follow files actually wired into an app's entry point. Legacy files
// included by isolated widget tests do not make those features navigable.
function imports(app) {
  const dir = resolve(mobile, app + '_app/lib');
  const found = new Map();
  function visit(path) {
    if (found.has(path)) return;
    const source = read(path).replace(/^\s*\/\/.*$/gm,'');
    found.set(path, source);
    for (const [,target] of source.matchAll(/^\s*(?:import|export|part)\s+['"]([^'"]+\.dart)['"]/gm)) {
      const prefix = 'package:' + app + '_app/';
      if (target.startsWith(prefix)) visit(resolve(dir, target.slice(prefix.length)));
      else if (!target.includes(':')) visit(resolve(dirname(path), target));
    }
  }
  visit(resolve(dir, 'main.dart'));
  return found;
}

for (const role of ['admin','agent','customer','collector','technician']) {
  const files = imports(role);
  const source = [...files.values()].join('\n');
  const calls = new Set([...source.matchAll(/['"](\/api\/[^'"?\s]+)/g)].map(m=>m[1]));
  test(role+' | '+files.size+' wired files and '+calls.size+' path literals avoid disabled modules and other portals', () => {
    assert.ok(disabled.includes('/api/tracking/consent') && disabled.includes('/api/tickets'));
    assert.ok(files.size > 15 && calls.size > 8);
    const conflicts = [];
    for (const path of calls) {
      const foreign = /^\/api\/(agent|admin|customer|collector|technician)\//.exec(path)?.[1];
      if (foreign && foreign !== role) {
        // Both of these collector namespace routes belong to the office,
        // with ordinary admin API authorization, not a collector cookie.
        const grant = new Map([
          ['/api/collector/setoran','keuangan.view'],
          ['/api/collector/confirm-settlement','keuangan.edit'],
        ]).get(path);
        if (role !== 'admin' || !grant) conflicts.push(path);
        else {
          const handler = read(resolve(api, path.slice('/api/'.length), 'route.ts'));
          assert.ok(handler.includes("requirePermission('" + grant + "'"), path);
          assert.ok(source.includes("'" + grant + "'"), grant);
        }
      }
      if (disabled.some(d=>d.endsWith('/') ? path.startsWith(d) : path === d)) conflicts.push(path);
    }
    assert.deepEqual(conflicts, []);
    assert.match(source,/Selector<AuthProvider, int\?>/);
    assert.match(source,/navigatorKey: PushService\.instance\.keyForSession\(session\)/);
    assert.match(source,/uploads\.bind\(\);/);
    assert.match(source,/final res = await request\(\);\s*if \(generation != uploads.generation\)/);
  });
}

test('staff, collectors, technicians and office settlements require a verified global admin', () => {
  const menu = read(resolve(mobile, 'admin_app/lib/features/more/more_menu_screen.dart'));
  const globalOnly = /static const _globalOnly = \{([\s\S]*?)\};/.exec(menu)?.[1];
  for (const label of ['الموظفون والفريق','المحصّل','الفنيون الميدانيون','تسويات المحصّلين']) {
    assert.ok(globalOnly?.includes("'" + label + "'"), label);
  }
  assert.match(menu, /if \(_globalOnly\.contains\(name\)\) return user\.isSuperAdmin;/);
  const settlement = read(resolve(mobile, 'admin_app/lib/features/collector_settlements/collector_settlement_screen.dart'));
  assert.match(settlement, /user\.isSuperAdmin && user\.can\('keuangan\.view'\) && user\.can\('keuangan\.edit'\)/);
  for (const [key, field] of [['expectedCount','invoice_count'], ['expectedAmount','total_amount']]) {
    const pair = "'" + key + "': r['" + field + "']";
    assert.ok(settlement.includes(pair + ',') && settlement.includes(pair + '.toString(),'));
  }
});

test('customer notification taps use only the navigator for the active verified login', () => {
  const push = read(resolve(mobile, 'customer_app/lib/core/push/push_service.dart'));
  const open = push.slice(push.indexOf('void _openNotifications()'), push.indexOf('Future<void> _setupLocalNotifications()'));
  assert.match(open, /_session == null[\s\S]*?_session != ApiClient.instance.uploads\.generation\) \{\s*return;\s*\}[\s\S]*?nav.push\(/);
  assert.doesNotMatch(open, /await\s/);
});
