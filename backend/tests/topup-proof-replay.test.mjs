import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

export const NextRequest = Request, NextResponse = Response;
export const rateLimit = async () => null, getUploadDir = () => '/fixture';
export const unlink = assert.fail;
let events, encoding;
export const notifyAdmins = () => events.push('notice');
export const open = async () => ({ writeFile: () => events.push('write'), close() {} });
export default function sharp() {
  return {
    metadata: async () => ({ format: 'jpeg' }), rotate() { return this; }, jpeg() { return this; },
    toBuffer() { events.push('encode'); return encoding ?? Buffer.from('jpeg'); },
  };
}
const session = { token: 'test', userId: 'customer' };
let current, fingerprint;
export const prisma = {
  customerSession: { findFirst: () => session },
  topupRequest: { findFirst: ({ where }) => {
    fingerprint = where.requestHash;
    return { id: 'stale' };
  } },
  $transaction: async fn => {
    events.push('begin');
    const result = await fn({
      $queryRaw: () => [{ id: session.userId, balance: 0 }],
      customerSession: { findFirst: () => current },
      topupRequest: {
        findFirst: () => null, // Pending unkeyed receipt was just decided.
        findUnique: () => ({ id: 'foreign', pppoeUserId: 'another', requestHash: fingerprint }),
        create: ({ data }) => { events.push('create'); return { ...data, status: 'PENDING' }; },
      },
    });
    events.push('end');
    return result;
  },
};

async function route(t) {
  const mocks = new Set(['next/server', 'sharp', 'node:fs/promises', '@/server/db/client', '@/lib/upload-dir',
    '@/server/services/notifications/event-notices.service', '@/server/middleware/rate-limit']);
  const hook = registerHooks({
    resolve(name, context, next) {
      if (mocks.has(name)) return { shortCircuit: true, url: import.meta.url };
      if (name === '@/server/finance/topup-request') {
        return { shortCircuit: true, url: new URL('../src/server/finance/topup-request.ts', import.meta.url).href };
      }
      return next(name, context);
    },
  });
  t.after(() => hook.deregister());
  const { POST } = await import('../src/app/api/customer/topup-request/route.ts');
  return function submit(keyed) {
    const body = new FormData();
    body.set('amount', '10000');
    body.set('paymentMethod', 'TRANSFER');
    body.set('proof', new File(['synthetic'], 'proof.jpg'));
    if (keyed) body.set('requestId', 'unique-key-00001');
    return POST(new Request('http://localhost', { method: 'POST', headers: { Authorization: 'Bearer test' }, body }));
  };
}

test('a stale proof lookup can neither bypass validation nor disclose an earlier receipt', async t => {
  const submit = await route(t);
  events = [];
  current = session;
  const created = await submit(false);
  assert.equal(created.status, 200);
  assert.equal((await created.json()).replayed, false);
  assert.deepEqual(events, ['begin', 'end', 'encode', 'begin', 'create', 'write', 'end', 'notice']);
  for (const [auth, status] of [[session, 409], [null, 401], [{ ...session, userId: 'another' }, 401]]) {
    current = auth;
    events = [];
    const response = await submit(true);
    assert.equal(response.status, status);
    assert.deepEqual(Object.keys(await response.json()), ['error']);
    assert.deepEqual(events, ['begin', 'end']);
  }
});

test('overlapping uploads share one transform and release a failed job before retry', async t => {
  const submit = await route(t);
  const original = prisma.topupRequest.findFirst;
  t.after(() => { prisma.topupRequest.findFirst = original; encoding = undefined; });
  current = session;
  events = [];
  let hints = 0;
  let fail;
  encoding = new Promise((_, reject) => { fail = reject; });
  prisma.topupRequest.findFirst = () => {
    if (++hints === 2) setImmediate(() => fail(new Error('synthetic decoder failure')));
    return null;
  };
  const responses = await Promise.all([submit(false), submit(false)]);
  assert.deepEqual(responses.map(response => response.status), [400, 400]);
  assert.deepEqual(events, ['encode']);
  encoding = undefined;
  assert.equal((await submit(false)).status, 200);
  assert.deepEqual(events, ['encode', 'encode', 'begin', 'create', 'write', 'end', 'notice']);
});
