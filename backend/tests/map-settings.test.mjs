import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as defaults from '../../frontend/src/lib/tracking-default-map.ts';

const source = readFileSync(new URL('../src/app/api/settings/map/route.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function mapApi(initial, authorized = true) {
  const calls = [];
  let current = initial;
  const mapSettings = {
    async findFirst() { calls.push('read'); return current },
    async update({ where, data }) { calls.push('update'); current = { ...where, ...data }; return current },
    async upsert({ create }) { calls.push('upsert'); current = create; return current },
  };
  const api = {};
  const modules = {
    'next/server': { NextResponse: Response },
    '@/server/db/client': { prisma: { mapSettings } },
    '@/server/middleware/api-auth': { requirePermission: async () => ({ authorized, response: new Response(null, { status: 403 }) }) },
  };
  new Function('exports', 'require', js)(api, id => id.endsWith('/map-defaults.ts') ? defaults : modules[id]);
  return { calls, read: async () => (await (await api.GET()).json()).settings,
    put: body => api.PUT({ json: async () => body }), get: api.GET };
}

test('map GET uses the Suwayri defaults without inserting a row and respects saved zeroes', async () => {
  const m = mapApi(null);
  const center = await m.read();
  assert.deepEqual([center.defaultLat, center.defaultLon], defaults.SUWAYRI_CENTER);
  assert.equal(center.defaultZoom, defaults.SUWAYRI_ZOOM);
  assert.deepEqual(m.calls, ['read']);
  const saved = { id: 'custom', defaultLon: 0, defaultLat: 0, defaultZoom: 9 };
  assert.deepEqual(await mapApi(saved).read(), saved);
});

test('map PUT rejects malformed coordinates and writes only on explicit save', async () => {
  const m = mapApi(null);
  const valid = { defaultLat: '0', defaultLon: '49.02', defaultZoom: '15' };
  for (const bad of [{defaultLat:''}, {defaultLat:'00x'}, {defaultLat:-91}, {defaultLon:181},
    {defaultLon:false}, {defaultZoom:12.5}, {defaultZoom:'15px'}]) {
    assert.equal((await m.put({ ...valid, ...bad })).status, 400);
  }
  assert.deepEqual(m.calls, []);
  assert.equal((await m.put(valid)).status, 200);
  assert.equal((await m.put({ ...valid, defaultLat: 12 })).status, 200);
  assert.deepEqual(m.calls, ['read','upsert','read','update']);
  assert.equal((await m.read()).defaultLat, 12);
  const old = mapApi({ id: 'custom' });
  assert.equal((await (await old.put(valid)).json()).settings.id, 'custom');
});

test('map permissions are checked before reading or writing settings', async () => {
  const m = mapApi(null, false);
  assert.equal((await m.get()).status, 403);
  assert.equal((await m.put({})).status, 403);
  assert.deepEqual(m.calls, []);
});
