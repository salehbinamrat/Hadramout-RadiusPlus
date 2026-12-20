import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the offline worker never serves or stores API data, even on direct navigation', async () => {
  const origin = 'https://example.invalid';
  const listeners = {};
  const cached = [], deleted = [];
  const cache = {
    put: req => cached.push(req.url),
    keys: async () => [{url: origin + '/api/pppoe/users'}, {url: origin + '/uploads/registrations/old.jpg'}, {url: origin + '/offline'}],
    delete: req => deleted.push(req.url),
  };
  const self = { location: { origin }, clients: { claim() {} }, addEventListener: (key, fn) => { listeners[key] = fn; } };
  vm.runInNewContext(source('../public/sw.js'), {
    self, URL, fetch: async () => new Response('fixture'),
    caches: { keys: async () => [], open: async () => cache },
  });
  function intercept(path, mode = 'navigate') {
    let response;
    listeners.fetch({ request: { url: origin + path, method: 'GET', mode }, respondWith: value => { response = value; } });
    return response;
  }
  for (const url of ['/uploads/topup-proofs/test.jpg','/api/uploads/pppoe-customers/id-cards/test.jpg','/api/pppoe/users/a/password','/api/pppoe/users/a?includeDocuments=1','/api/pppoe/users']) {
    for (const mode of ['navigate','cors']) assert.equal(intercept(url, mode), undefined);
  }
  let activated;
  listeners.activate({waitUntil: task => { activated = task; }});
  await activated;
  assert.deepEqual(deleted, [origin + '/api/pppoe/users', origin + '/uploads/registrations/old.jpg']);
  await intercept('/offline');
  assert.deepEqual(cached, [origin + '/offline']);
});

test('ordinary subscriber and approval views cannot render embedded credential fields', () => {
  const base = '../src/app/admin/pppoe/';
  assert.doesNotMatch(source(base + 'users/[id]/page.tsx'), /user\??\.password/);
  assert.doesNotMatch(source(base + 'users/page.tsx'), /diff\.(db|mikrotik)\??\.password|secret\??\.password/);
  assert.doesNotMatch(source(base + 'registrations/page.tsx'), /pppoeUser\??\.password/);
});
