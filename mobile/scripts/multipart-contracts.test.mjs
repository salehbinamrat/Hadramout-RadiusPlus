// Complements api-contracts: include multipart wrappers and both branches of
// the attendance call. Unknown dynamic paths must be reviewed explicitly.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const route = path => read('../../backend/src/app/api/' + path + '/route.ts');
const server = file => read('../../backend/src/server/' + file + '.ts');
const apps = ['admin', 'agent', 'collector', 'customer', 'technician'];
const dart = (app, file) => read('../' + app + '_app/lib/' + file);
const files = apps.flatMap(app =>
  readdirSync(new URL('../' + app + '_app/lib/', import.meta.url), {recursive: true})
    .filter(file => file.endsWith('.dart'))
    .map(file => ({app, file, source: dart(app, file)})));

const attendance = ['face', 'check-in', 'check-out'].map(action => ({
  clients: ['collector', 'technician'], path: 'attendance/me/' + action, disabled: true,
}));
const forms = [
  ...attendance,
  {clients: ['admin', 'admin'], path: 'tickets/upload', disabled: true},
  {clients: ['agent'], path: 'upload/payment-proof', guard: 'rateLimit(request, RateLimitPresets.strict)'},
  {clients: ['agent'], path: 'agent/tickets/upload', guard: 'requireAgentAuth(request)'},
  {clients: ['customer'], path: 'customer/tickets/upload', guard: 'getSession(request)'},
  {clients: ['customer'], path: 'customer/invoices/[id]/manual-payment', guard: 'getCustomerUserFromRequest(request)',
    fields: ['bankName', 'accountName', 'expectedAmount', 'notes']},
  {clients: ['customer'], path: 'customer/topup-request', guard: 'session.token !== token',
    file: 'proof', fields: ['amount', 'paymentMethod', 'note', 'requestId']},
  {clients: ['technician'], path: 'technician/upload', guard: 'verifyTechnician(req)', fields: ['type']},
  ...[
    ['upload/pppoe-customer', 'customers.edit', ['type']],
    ['upload/logo', 'settings.edit'],
    ['upload/banner', 'settings.edit'],
    ['admin/invoices/import', 'invoices.edit'],
    ['pppoe/users/bulk', 'customers.edit'],
    ['hotspot/voucher/import', 'vouchers.generate', ['profileId', 'batchCode', 'routerId', 'action', 'snapshot', 'voucherType']],
    ['admin/system/freeradius-backup/upload', 'settings.edit'],
    ['backup/restore', 'settings.edit'],
  ].map(([path, permission, fields]) => ({
    clients: ['admin'], path, fields, guard: "requirePermission('" + permission + "')",
  })),
];

function calls({source, app, file}) {
  const result = [];
  // Bound inspection to the relevant call, and to its preceding FormData
  // declaration for apps that build their own payloads.
  const pattern = /(?:\.(postForm|upload)\s*\(|\bpickAndUpload\s*\((?!\s*BuildContext\b)[^,]+,|\b_uploadTo\s*\((?!String\b))\s*([^,;)]*)/g;
  for (const match of source.matchAll(pattern)) {
    const [, method, expression] = match;
    if (method === 'upload' && expression === 'path' && app === 'admin' &&
        ['core/files.dart', 'features/resources/settings_resources.dart'].includes(file.replaceAll('\\', '/'))) continue;
    const paths = [...expression.matchAll(/['"]\/api\/([^'"]+)['"]/g)];
    assert.ok(paths.length, 'Unresolved multipart target in ' + file + ': ' + expression);
    const start = ['agent', 'customer'].includes(app)
      ? source.lastIndexOf('final ', source.lastIndexOf(';', match.index)) : match.index;
    const body = source.slice(start, source.indexOf(';', match.index));
    for (const [, path] of paths) {
      result.push({app, path: path.replace('${widget.invoiceId}', '[id]'), body});
    }
  }
  return result;
}

const found = files.flatMap(calls);
test('all mobile multipart call sites and conditional targets are accounted for', () => {
  assert.deepEqual(found.map(({app, path}) => app + '/' + path).sort(),
    forms.flatMap(({clients, path}) => clients.map(app => app + '/' + path)).sort());
  assert.throws(() => calls({app: 'agent', file: 'unknown.dart', source: 'api.postForm(path, data);'}), /Unresolved/);
});

for (const {path, guard, disabled, file = 'file', fields = []} of forms) {
  test('multipart POST /api/' + path, () => {
    const source = route(path);
    const post = source.split(/export async function POST\s*\(/)[1];
    assert.ok(post, 'missing POST');
    if (disabled) {
      assert.match(source, /disabled:\s*true/);
      assert.match(post, /DISABLED_RESPONSE,\s*\{\s*status:\s*410/);
      assert.doesNotMatch(post, /\.formData\(/);
      return;
    }
    if (path === 'backup/restore') {
      const parse = post.indexOf('saveBackupUpload(request,');
      assert.ok(parse >= 0 && post.slice(0, parse).includes(guard));
      assert.doesNotMatch(post, /\.formData\(/);
      assert.match(server('services/backup-upload'), /field !== 'preview'/);
      for (const call of found.filter(item => item.path === path)) assert.match(call.body, /field: 'preview'/);
      assert.match(post, /applied: false/);
      return;
    }
    const parse = post.indexOf('.formData(');
    assert.ok(parse >= 0 && post.slice(0, parse).includes(guard), 'missing guard before multipart parsing: ' + guard);
    let receiver = post;
    if (path === 'technician/upload' || path === 'upload/pppoe-customer') {
      assert.match(post, /readMobilePhoto\(form, /);
      receiver = server('services/mobile-photo-upload');
    }
    if (path === 'customer/topup-request') {
      assert.match(post, /parseTopupForm\(form\)/);
      assert.match(post, /topupRequestId\(form,/);
      receiver = server('finance/topup-request');
    }
    for (const key of [file, ...fields]) {
      assert.match(receiver, new RegExp("\\.get(?:All)?\\(['\"]" + key + "['\"]\\)"));
    }
    for (const {app, body} of found.filter(call => call.path === path)) {
      for (const key of fields) assert.ok(body.includes("'" + key + "':"), 'missing client field ' + key);
      if (app === 'admin') assert.doesNotMatch(body, /\bfield\s*:/);
      else if (app === 'technician') assert.match(body, /fileField:\s*'file'/);
      else assert.ok(body.includes("'" + file + "':") && body.includes('MultipartFile.from'), 'missing upload ' + file);
    }
  });
}

test('multipart wrappers preserve files and use POST', () => {
  for (const app of apps) {
    const api = dart(app, 'core/api/api_client.dart');
    const method = app === 'admin' ? ' upload(' : ' postForm(';
    const wrapper = api.slice(api.indexOf(method)).split('\n  Future<')[0];
    assert.match(wrapper, /_dio\.post\(\s*path,\s*data:\s*(?:form|data)\b/);
    if (app === 'admin') assert.match(wrapper, /field = 'file'[\s\S]*field: await MultipartFile\.fromFile/);
    if (app === 'technician') assert.match(wrapper, /fileField: await MultipartFile\.fromFile\(filePath\)/);
  }
  assert.match(dart('admin', 'core/files.dart'), /field = 'file'[\s\S]*\.upload\(path, file\.path!, field: field, filename: file\.name, fields: fields\)/);
  assert.match(dart('admin', 'features/resources/settings_resources.dart'), /_uploadTo\(String path\)[\s\S]*?\.upload\(path, file\.path, filename: file\.name\)/);
});

test('multipart session, role, and router scope checks', () => {
  assert.match(route('agent/deposit/manual-request'), /requireAgentAuth\(request\)/);
  assert.match(server('auth/agent-jwt'), /!agent\.isActive/);
  for (const path of ['customer/tickets/upload', 'customer/invoices/[id]/manual-payment', 'customer/topup-request']) {
    const source = path === 'customer/invoices/[id]/manual-payment' ? server('auth/customer-session') : route(path);
    assert.match(source, /verified:\s*true/);
    assert.match(source, /expiresAt:\s*\{\s*gte?:\s*new Date\(/);
  }
  assert.match(server('auth/customer-session'), /session\?\.token === token/);
  assert.match(server('auth/customer-session'), /row\?\.token === token && row\.userId === userId/);
  assert.match(route('customer/invoices/[id]/manual-payment'), /lockCustomerSession\(tx, request, user.id\)/);
  assert.match(route('customer/invoices/[id]/manual-payment'), /userId:\s*user\.id/);
  const tech = server('auth/technician-auth');
  assert.match(tech, /!admin\?\.isActive\s*\|\|\s*admin\.role !== 'TECHNICIAN'/);
  assert.match(tech, /tech\?\.isActive/);
  assert.match(route('hotspot/voucher/bulk'), /!canAccessRouter\(operatorScope, routerId\)/);
  assert.match(route('hotspot/voucher/import'), /!canAccessRouter\(operatorScope, routerId\)/);
  const radius = route('admin/system/freeradius-backup/upload');
  assert.match(radius, /role !== 'SUPER_ADMIN'/);
  assert.match(radius, /endsWith\('\.tar\.gz'\)/);
  assert.match(dart('admin', 'features/resources/radius_resources.dart'), /isSuperAdmin != true[\s\S]*?backupFormat: BackupFormat\.freeRadius/);
  assert.match(dart('admin', 'features/resources/settings_resources.dart'), /'\/api\/backup\/restore', backupFormat: BackupFormat\.database/);
});

test('disabled multipart features stay outside mobile navigation', () => {
  for (const {app, file, source} of files) {
    const feature = app === 'admin' ? 'tickets' : ['collector', 'technician'].includes(app) ? 'attendance' : null;
    if (!feature || file.replaceAll('\\', '/').startsWith('features/' + feature + '/')) continue;
    assert.doesNotMatch(source, new RegExp("(?:import|export)\\s+['\"][^'\"]*\\b" + feature + "/"), file);
  }
});
