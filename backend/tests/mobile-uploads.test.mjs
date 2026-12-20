// Run the actual handlers and Sharp with isolated session/database/file adapters.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import ts from 'typescript';

function load(file, dependencies) {
  const source = readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  }});
  const exports = {};
  vm.runInNewContext(outputText, {exports, Buffer, process: {env: {NEXTAUTH_SECRET:'test-only'}}, require(name) {
    assert.ok(Object.hasOwn(dependencies, name), 'Unmocked dependency: ' + name);
    return dependencies[name];
  }});
  return exports;
}

const photo = load('server/services/mobile-photo-upload', {sharp});
const profiles = {
  radius: ['admin/system/freeradius-backup/upload', 'settings.edit'],
  admin: ['upload/pppoe-customer', 'customers.edit'],
  technician: ['technician/upload'],
};

function fixture(profile) {
  const [route, permission] = profiles[profile];
  const state = {
    allowed: true, admin: {id: 'user', role: 'SUPER_ADMIN', isActive: true},
    technician: {id: 'user', isActive: true}, payload: {id: 'user', role: 'technician'},
    parsed: 0, written: [],
  };
  const db = {prisma: {
    adminUser: {findUnique: async ({where}) => where.id === 'user' ? state.admin : null},
    technician: {findUnique: async ({where}) => where.id === 'user' ? state.technician : null},
  }};
  const auth = load('server/auth/technician-auth', {
    'server-only': {}, '@/server/db/client': db,
    '@/server/auth/technician-secret': {TECH_JWT_SECRET: 'fixture'},
    jose: {jwtVerify: async () => ({payload: state.payload})},
  });
  const {POST} = load('app/api/' + route + '/route', {
    'next/server': {NextResponse: Response}, crypto, path,
    '@/server/db/client': db,
    '@/server/auth/technician-auth': auth,
    '@/server/services/upload-claim': load('server/services/upload-claim', {'node:crypto':crypto}),
    '@/server/services/mobile-photo-upload': photo,
    '@/server/middleware/api-auth': {requirePermission: async key => {
      assert.equal(key, permission);
      return state.allowed
        ? {authorized: true, userId: 'user', session: {user: {role: 'SUPER_ADMIN'}}}
        : {authorized: false, response: Response.json({}, {status: 403})};
    }},
    '@/lib/upload-dir': {getUploadDir: (...segments) => path.join('uploads', ...segments)},
    'fs/promises': {writeFile: async (name, bytes, options) => {
      assert.equal(options.flag, 'wx');
      state.written.push({name, bytes});
    }},
    '@/server/services/freeradius-backup.service': {saveUploadedBackup: (name, bytes) => {
      state.written.push({name, bytes});
      return 'saved.tar.gz';
    }},
  });
  state.post = form => POST({
    cookies: {get: name => state.allowed && name === 'technician-token' ? {value: 'fixture'} : null},
    formData: async () => {
      state.parsed++;
      if (!form) throw new Error('invalid multipart');
      return form;
    },
  });
  return state;
}

function upload(bytes, mime, kind, name = 'report.txt') {
  const form = new FormData();
  form.append('file', new Blob([bytes], {type: mime}), name);
  if (kind) form.set('type', kind);
  return form;
}

const image = format => sharp({create: {width: 6, height: 4, channels: 3, background: '#237'}}).toFormat(format).toBuffer();
const png = await image('png');

test('permission denial and account suspension precede form parsing', async () => {
  for (const profile of ['radius', 'admin']) {
    const f = fixture(profile);
    f.allowed = false;
    assert.equal((await f.post()).status, 403);
    f.allowed = true;
    f.admin.isActive = false;
    assert.equal((await f.post()).status, 403);
    f.admin = null;
    assert.equal((await f.post()).status, 403);
    assert.equal(f.parsed, 0);
    assert.equal(f.written.length, 0);
  }
});

test('FreeRADIUS checks the current role and rejects malformed or oversize archives', async () => {
  const f = fixture('radius');
  const archive = upload('fixture', 'application/gzip', null, 'backup.tar.gz');
  f.admin.role = 'FINANCE';
  assert.equal((await f.post(archive)).status, 403);
  assert.equal(f.parsed, 0);
  f.admin.role = 'SUPER_ADMIN';
  const text = new FormData();
  text.set('file', 'backup.tar.gz');
  const duplicate = upload('a', '', null, 'first.tar.gz');
  duplicate.append('file', new Blob(['b']), 'second.tar.gz');
  for (const form of [undefined, text, duplicate, upload('x', '', null, 'config.zip'),
    upload('', '', null, 'empty.tar.gz'), upload(Buffer.alloc(10 * 1024 * 1024 + 1), '', null, 'big.tar.gz')]) {
    assert.equal((await f.post(form)).status, 400);
  }
  assert.equal(f.written.length, 0);
  const result = await f.post(archive);
  assert.equal((await result.json()).savedAs, 'saved.tar.gz');
  assert.equal(f.written.length, 1);
});

test('technician cookie, token role, live technician and current admin role precede decoding', async () => {
  const f = fixture('technician');
  f.allowed = false;
  assert.equal((await f.post()).status, 401);
  f.allowed = true;
  f.payload.role = 'other';
  assert.equal((await f.post()).status, 401);
  f.payload.role = 'technician';
  f.technician.isActive = false;
  assert.equal((await f.post()).status, 401);
  f.payload.type = 'admin_user';
  assert.equal((await f.post()).status, 401);
  f.admin.role = 'TECHNICIAN';
  f.admin.isActive = false;
  assert.equal((await f.post()).status, 401);
  assert.equal(f.parsed, 0);
  f.admin.isActive = true;
  assert.equal((await f.post(upload(png, 'image/png'))).status, 200);
  assert.equal(f.written.length, 1);
});

for (const profile of ['admin', 'technician']) {
  test(profile + ' rejects duplicate, invalid, mismatched and oversized uploads before persistence', async () => {
    const f = fixture(profile);
    const text = new FormData();
    text.set('file', 'x');
    const badType = upload(png, 'image/png', 'idCard');
    badType.append('type', 'installation');
    const duplicate = upload(png, 'image/png');
    duplicate.append('file', new Blob([png], {type: 'image/png'}), 'second.png');
    for (const form of [undefined, text, duplicate, badType, upload(png, 'image/png', 'other'),
      upload('not an image', 'image/png'), upload(png.subarray(0, 40), 'image/png'),
      upload(png, 'image/jpeg'), upload(png, 'text/plain'), upload('', 'image/png'),
      upload(Buffer.alloc(5 * 1024 * 1024 + 1), 'image/jpeg')]) {
      assert.equal((await f.post(form)).status, 400);
    }
    if (profile === 'admin') {
      assert.equal((await f.post(upload(png, 'image/png', 'ticket'))).status, 400);
      assert.equal((await f.post(upload(await image('gif'), 'image/gif'))).status, 400);
    }
    assert.equal(f.written.length, 0);
  });

  test(profile + ' encodes decoded photos and uses server-selected paths and extensions', async () => {
    const f = fixture(profile);
    const cases = [['png', 'idCard', 'pppoe-customers/id-cards'], ['jpeg', 'installation', 'pppoe-customers/installations'],
      ['webp', undefined, profile === 'admin' ? 'pppoe-customers/installations' : 'tickets']];
    if (profile === 'technician') cases.push(['gif', 'ticket', 'tickets']);
    for (const [format, kind, dir] of cases) {
      const input = Buffer.concat([await image(format), Buffer.from('trailing-marker')]);
      const response = await f.post(upload(input, 'image/' + format, kind));
      assert.equal(response.status, 200);
      const {url, filename} = await response.json();
      assert.ok(url.startsWith('/uploads/' + dir + '/'));
      assert.ok(url.endsWith('.' + (format === 'jpeg' ? 'jpg' : format)));
      const {name, bytes} = f.written.at(-1);
      assert.equal('/' + name.split(path.sep).join('/'), url);
      if (profile === 'admin') assert.equal(filename, path.basename(name));
      assert.equal(bytes.includes('trailing-marker'), false);
      assert.equal((await sharp(bytes).metadata()).format, format);
    }
    assert.equal(f.written.length, cases.length);
  });
}

test('public registration returns an HTTP 429 before parsing any upload, then checks the bytes on retry', async () => {
  let limited = true, parsed = 0;
  const { POST } = load('app/api/public/upload-registration/route', {
    'next/server': {NextResponse: Response}, 'node:crypto': crypto, 'node:path': path, 'node:fs/promises': {},
    '@/server/auth/portal-cookie': {}, '@/lib/upload-dir': {}, '@/server/services/upload-claim': {},
    '@/server/middleware/rate-limit': {rateLimit: async () => limited},
    '@/server/services/mobile-photo-upload': photo,
  });
  const request = { headers: new Headers(), formData: async () => {
    parsed++;
    return upload('not an image', 'image/png', 'idCard');
  }};
  const blocked = await POST(request);
  assert.ok(blocked instanceof Response);
  assert.equal(blocked.status, 429);
  assert.equal(parsed, 0);
  limited = false;
  assert.equal((await POST(request)).status, 400);
  assert.equal(parsed, 1);
});
