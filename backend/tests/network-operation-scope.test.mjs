import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = file => readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
const compiled = new Map();
function moduleFrom(file, deps) {
  if (!compiled.has(file)) {
    const output = ts.transpileModule(source(file), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    compiled.set(file, new Function('exports', 'require', output));
  }
  const exports = {};
  compiled.get(file)(exports, key => {
    if (Object.hasOwn(deps, key)) return deps[key];
    if (['util','crypto','stream','stream/promises','path'].includes(key)) return require(key);
    if (key.startsWith('@/') || ['nanoid','fs'].includes(key)) return {};
    throw new Error('Unexpected dependency ' + key);
  });
  return exports;
}

function fixture() {
  const actor = { id: 'staff', isActive: true, role: 'TECHNICIAN', collectorRouterIds: ['west'] };
  const events = [];
  const session = { user: { id: actor.id, role: actor.role } };
  let permission = true;
  const deps = {
    'next/server': { NextResponse: Response },
    '@/server/middleware/api-auth': { requirePermission: async () => permission ?
      { authorized: true, userId: 'staff', session } :
      { authorized: false, response: Response.json({}, { status: 401 }) } },
    '@/server/db/client': { prisma: {
      adminUser: { findUnique: async () => actor },
      router: { findUnique: async ({where}) => { events.push(where); return null; } },
      networkServer: { findMany: async () => { events.push('inventory'); return []; } },
      networkOLTRouter: {
        findMany: async ({where}) => { events.push(where); return []; },
        delete: async ({where}) => { events.push(where); return {}; },
        update: async ({where}) => { events.push(where); return { olt: {} }; },
      },
      splice_points: { findUnique: async () => { events.push('splice'); return null; } },
      vpnServer: { findMany: async () => { events.push('vpn'); return []; } },
      radcheck: { findMany: async () => { events.push('radius'); return []; }, count: async () => 0 },
    } },
    '@/server/network/vpn-directory': { localIds: [] },
    '@/server/network/tunnel-status': {}, '@/server/network/tunnel-settings': {},
    '@/server/crypto/secret-vault': {}, '@/server/services/isolation.service': {},
    'fs/promises': { readFile: async () => { events.push('file'); return '{}'; } },
    child_process: { exec() { throw Error('no host commands'); }, execFile() { throw Error('no host commands'); } },
    'node-routeros': {}, os: {},
  };
  const scope = moduleFrom('server/auth/tenant-scope', deps);
  deps['./tenant-scope'] = deps['@/server/auth/tenant-scope'] = scope;
  deps['@/server/auth/resolve-operator-scope'] = moduleFrom('server/auth/resolve-operator-scope', deps);
  deps['@/server/middleware/operation-access'] = moduleFrom('server/middleware/operation-access', deps);
  const route = path => moduleFrom('app/api/' + path + '/route', deps);
  const request = { url: 'http://localhost/?connectionId=link', nextUrl: new URL('http://localhost/'),
    json: async () => { events.push('body'); return {connectionId:'link',action:'invalid'}; } };
  return { actor, session, events, request, route, deps, deny() { permission = false; } };
}
const target = id => ({params: Promise.resolve({id})});

test('a delegated permission and stale role do not grant machine-wide reads or writes', async () => {
  const f = fixture();
  f.session.user.role = 'SUPER_ADMIN';
  for (const [path, method] of [
    ['network/vps-l2tp-info','GET'], ['network/vpn-server','GET'], ['network/servers','GET'],
    ['admin/cloudflare-tunnel','POST'], ['freeradius/radcheck','GET'], ['network/routers/test-gateway','POST'],
  ]) {
    const run = f.route(path)[method];
    assert.equal((await run(f.request)).status,403,path);
  }
  assert.deepEqual(f.events,[]);
  f.actor.role = f.session.user.role = 'SUPER_ADMIN';
  const get = f.route('network/servers').GET;
  assert.equal((await get()).status,200);
  f.actor.isActive = false;
  assert.equal((await get()).status,403);
  f.actor.isActive = true;
  f.session.user.id = 'different';
  assert.equal((await get()).status,403);
  f.deny();
  assert.equal((await get()).status,401);
  assert.deepEqual(f.events,['inventory']);
});

test('router endpoints respect current scope before querying the device or reading a body', async () => {
  const f = fixture();
  for (const [path, method] of [['interfaces','GET'],['setup-radius','POST'],['setup-isolir','POST'],
    ['detect-public-ip','POST'],['uplinks','GET'],['uplinks','POST'],['uplinks','PUT'],['uplinks','DELETE']]) {
    const run = f.route('network/routers/[id]/' + path)[method];
    assert.equal((await run(f.request,target('east'))).status,403,path);
  }
  assert.deepEqual(f.events,[]);
  const get = f.route('network/routers/[id]/uplinks').GET;
  assert.equal((await get(f.request,target('west'))).status,200);
  f.actor.collectorRouterIds = ['east'];
  assert.equal((await get(f.request,target('west'))).status,403);
  assert.deepEqual(f.events,[{routerId:'west'}]);
});

test('uplink edits cannot use a connection ID from another router', async () => {
  const f = fixture();
  f.actor.role = f.session.user.role = 'SUPER_ADMIN';
  const uplinks = f.route('network/routers/[id]/uplinks');
  for (const run of [uplinks.PUT, uplinks.DELETE]) {
    assert.equal((await run(f.request,target('west'))).status,200);
    assert.deepEqual(f.events.at(-1),{id:'link',routerId:'west'});
  }
});

test('retired splice detail and deletion never access persisted records', async () => {
  const f = fixture();
  f.actor.role = f.session.user.role = 'SUPER_ADMIN';
  const route = f.route('network/splices/[id]');
  for (const run of [route.GET, route.DELETE]) {
    assert.equal((await run(f.request,target('retired'))).status,410);
  }
  assert.deepEqual(f.events,[]);
});

// Keep a separate list of expected operations. Loading these handlers uses only
// the in-memory authorization record. No network, file store or command is available.
const machineOperations = {
  'pppoe/areas': 'POST PUT DELETE',
  'admin/cloudflare-tunnel': 'GET POST',
  'admin/ippool/[...path]': 'GET POST PUT DELETE',
  'admin/ippool': 'POST DELETE',
  'admin/system/freeradius-backup/download': 'GET',
  'admin/system/freeradius-backup/restore': 'POST',
  'admin/system/freeradius-backup': 'GET POST',
  'backup/create': 'POST',
  'backup/delete/[id]': 'DELETE',
  'backup/download/[id]': 'GET',
  'backup/health': 'GET',
  'backup/history': 'GET',
  'backup/restore': 'POST',
  'backup': 'GET POST',
  'backup/telegram/settings': 'GET PUT',
  'backup/telegram/test': 'POST',
  'freeradius/cleanup-stale': 'POST',
  'freeradius/config/list': 'GET',
  'freeradius/config/read': 'POST',
  'freeradius/config/save': 'POST',
  'freeradius/logs': 'GET',
  'freeradius/radcheck': 'GET POST DELETE',
  'freeradius/radtest': 'POST',
  'freeradius/restart': 'POST',
  'freeradius/start': 'POST',
  'freeradius/status': 'GET',
  'freeradius/stop': 'POST',
  'network/auto-connect': 'POST',
  'network/connections': 'DELETE',
  'network/customers/assign': 'GET POST PUT DELETE',
  'network/impact': 'GET',
  'network/nodes/[id]': 'GET PUT DELETE',
  'network/nodes': 'POST',
  'network/quality': 'GET',
  'network/routers/[id]/uplinks': 'POST PUT DELETE',
  'network/routers/test': 'POST',
  'network/routers/test-gateway': 'POST',
  'network/servers': 'GET POST PUT DELETE',
  'network/trace': 'GET',
  'network/vpn-client': 'GET POST PATCH PUT DELETE',
  'network/vpn-routing': 'POST',
  'network/vpn-server/l2tp-control': 'POST',
  'network/vpn-server/pptp-control': 'POST',
  'network/vpn-server': 'GET POST PUT DELETE',
  'network/vpn-server/setup': 'POST',
  'network/vpn-server/sstp-control': 'POST',
  'network/vpn-server/test': 'POST',
  'network/vps-info': 'GET',
  'network/vps-l2tp-info': 'GET',
  'network/vps-l2tp-peer': 'GET POST PATCH',
  'network/vps-wg-peer': 'GET POST PATCH',
  'system/radius': 'GET POST',
};

test('all unscoped network and host operations reject a live branch technician, even with delegated permissions', async () => {
  const f = fixture();
  for (const [path, methods] of Object.entries(machineOperations)) {
    const route = f.route(path);
    for (const method of methods.split(' ')) {
      const response = await route[method](f.request,target('west'));
      assert.equal(response.status,403,method + ' ' + path);
      assert.equal(response.headers.get('cache-control'),'private, no-store',path);
      assert.deepEqual(f.events,[],path);
    }
  }
});

test('a device connection failure closes the client without exposing driver errors', async () => {
  const f = fixture();
  const sentinel = 'fixture-unexpected-detail';
  f.deps['@/server/db/client'].prisma.router.findUnique = async () => ({ id: 'west', isActive: true });
  f.deps['@/server/crypto/secret-vault'].decryptSecretSafe = () => '';
  f.deps['node-routeros'].RouterOSAPI = class {
    async connect() { throw new Error(sentinel); }
    async close() { f.events.push('closed'); }
  };
  for (const [path, method] of [['interfaces','GET'],['detect-public-ip','POST']]) {
    const response = await f.route('network/routers/[id]/' + path)[method](f.request,target('west'));
    assert.equal(response.status,503);
    assert.equal((await response.text()).includes(sentinel),false);
  }
  assert.deepEqual(f.events,['closed','closed']);
});

test('preparing a script on an assigned router cannot create global RADIUS defaults', async () => {
  const f = fixture();
  const db = f.deps['@/server/db/client'].prisma;
  db.router.findUnique = async () => ({ id: 'west', name: 'west', nasname: '192.0.2.10', isActive: true });
  db.radgroupreply = {
    async findFirst() { f.events.push('read'); return null; },
    async create() { f.events.push('write'); },
  };
  const endpoint = await import('../src/server/network/radius-endpoint.ts');
  f.deps['@/server/network/radius-endpoint'] = { ...endpoint, radiusServerAddress: () => '10.0.3.39' };
  f.deps['@/server/crypto/secret-vault'].decryptSecret = () => 'synthetic';
  const run = f.route('network/routers/[id]/setup-radius').POST;
  const preview = (body)=>run({json:async()=>body},target('west'));
  const hotspot={service:'hotspot',server:'hs-vlan24 home',profile:'hsprof2'};
  const response = await run({json:async()=>hotspot},target('west'));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const prepared = await response.json();
  for (const script of [prepared.scriptRos6, prepared.scriptRos7]) {
    assert.match(script,/address=10\.0\.3\.39 secret="synthetic" src-address=192\.0\.2\.10 /);
    assert.doesNotMatch(script,/require-message-auth=no/);
    assert.match(script,/use-radius=yes radius-accounting=yes/);
  }
  assert.deepEqual(f.events,[]);
  f.actor.role = f.session.user.role = 'SUPER_ADMIN';
  const scoped=(await (await preview(hotspot)).json()).script;
  assert.match(scoped,/service=hotspot called-id="hs-vlan24 home"/);
  assert.doesNotMatch(scoped,/\/ppp|\/ip firewall|remove|profile set \[find\]/);
  assert.match(scoped,/Shared HotSpot profile/);
  for(const payload of [{},{...hotspot,server:'x"\n/quit'},{service:'ppp'}])
    assert.equal((await preview(payload)).status,400);
  const ppp=(await (await preview({service:'ppp',confirmPpp:true})).json()).script;
  assert.match(ppp,/service=ppp /);
  assert.doesNotMatch(ppp,/hotspot|remove/);
  assert.deepEqual(f.events,[]);
});

test('scoped area counts never read or populate the shared global cache', async () => {
  const f = fixture();
  let cached;
  f.deps['@/server/cache/redis'] = {
    CACHE_KEYS: { areas: 'areas' }, CACHE_TTL: { static: 30 },
    cacheAside: async (key, _ttl, load) => {
      f.events.push(key);
      return cached ??= await load();
    },
  };
  f.deps['@/server/db/client'].prisma.pppoeArea = { findMany: async args => {
    const where = args.include._count.select.users.where;
    if (!where.routerId) return [{ id: 'global', _count: { users: 99 } }];
    assert.deepEqual(where, { routerId: { in: ['west'] }, areaId: 'branch' });
    assert.deepEqual(args.where, { id: 'branch' });
    return [{ id: 'branch', _count: { users: 2 } }];
  } };
  const read = f.route('pppoe/areas').GET;
  f.actor.role = f.session.user.role = 'SUPER_ADMIN';
  assert.equal((await (await read()).json()).areas[0].userCount,99);
  f.actor.role = f.session.user.role = 'VIEWER';
  f.actor.areaId = 'branch';
  assert.deepEqual(await (await read()).json(), { areas: [{ id: 'branch', _count: { users: 2 }, userCount: 2 }], count: 1 });
  f.actor.isActive = false;
  assert.equal((await read()).status,403);
  assert.deepEqual(f.events, ['areas']);
});
