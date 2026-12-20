// Node 24, backend directory: node tests/phase01-closure-cost.lab.mjs photos
// Or: node tests/phase01-closure-cost.lab.mjs database
// The latter requires an empty, migrated phase01_closure on disposable loopback
// MariaDB with matching DATABASE_URL / TEST_DATABASE_URL and V24_DISPOSABLE_DB=yes.
// Destroy the resulting synthetic database with the isolated instance.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const source = file => new URL('../src/' + file, import.meta.url).href;
const emit = row => console.log(JSON.stringify(row));
const round = n => +n.toFixed(2);
let router = 'lab-west';
export let UPLOAD_DIR, prisma;
export const requirePermission = key => ({ authorized: key === 'customers.view', userId: 'lab' });
export const checkPermission = (_, key) => ({ authorized: key === 'customers.edit' });
export const resolveSessionOperatorScope = () => ({
  userId: 'lab', isGlobal: false, isDenied: false, allowedRouterIds: [router], allowedAreaId: null,
});
export const canReadRelatedUpload = () => { throw Error('Unexpected attachment type'); };
export const sendDeadTaskAlert = async () => { throw Error('No alerts in the benchmark'); };

// Use the real route, ownership query, filesystem and worker. Substitute the
// logged-in editor, confine storage to a temporary folder, and block transports.
const adapters = new Set(['server-only', '@/server/db/client', '@/lib/upload-dir',
  '@/server/middleware/api-auth', '@/server/auth/resolve-operator-scope',
  './related-upload-access', '../notifications/alert.service']);
registerHooks({ resolve(name, context, next) {
  if (context.parentURL?.startsWith(source(''))) {
    if (adapters.has(name)) return { shortCircuit: true, url: import.meta.url };
    if (name.startsWith('@/')) return { shortCircuit: true, url: source(name.slice(2) + '.ts') };
    if (name.startsWith('./')) return { shortCircuit: true, url: new URL(name + '.ts', context.parentURL).href };
    if (name !== 'sharp' && !name.startsWith('node:')) throw Error('Unexpected import: ' + name);
  }
  return next(name, context);
}});

async function sample(run, concurrency = 1) {
  const times = [];
  await run();
  const start = performance.now();
  for (let i = 0; i < 20; i += concurrency) {
    await Promise.all(Array.from({ length: concurrency }, async () => {
      const t = performance.now();
      await run();
      times.push(performance.now() - t);
    }));
  }
  times.sort((a, b) => a - b);
  return { concurrency, n: times.length, medianMs: round((times[9] + times[10]) / 2),
    p95ms: round(times[18]), wallMs: round(performance.now() - start) };
}

async function photos() {
  // Repeatable detail and sensor-like noise. Generation is outside all workers.
  const width = 4000, height = 2000, rgb = Buffer.alloc(width * height * 3);
  let seed = 731;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const noise = seed >>> 26;
      rgb[i++] = (x % 192) + noise;
      rgb[i++] = (y % 192) + noise;
      rgb[i++] = ((x ^ y) % 192) + noise;
    }
  }
  const input = await sharp(rgb, { raw: { width, height, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
  for (const type of ['identity', 'receipt']) for (const count of ['1', '2']) {
    const child = spawnSync(process.execPath, [import.meta.filename, 'worker', type, count], { input, encoding: 'utf8' });
    if (child.status !== 0) throw Error(child.stderr || child.error || child.signal);
    process.stdout.write(child.stdout);
  }
}

async function worker(type, count) {
  assert.ok(['1', '2'].includes(count));
  sharp.concurrency(1);
  const { readMobilePhoto } = await import(source('server/services/mobile-photo-upload.ts'));
  const { readReceiptUpload } = await import(source('server/services/receipt-upload.ts'));
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const file = new File(chunks, 'detail.jpg', { type: 'image/jpeg' });
  const form = new FormData();
  form.set('file', file);
  form.set('type', 'idCard');
  let output;
  const beforeMiB = round(process.memoryUsage.rss() / 1048576);
  const timings = await sample(async () => {
    const photo = type === 'identity' ? await readMobilePhoto(form, 'admin') : await readReceiptUpload(file);
    assert.ok(photo?.data?.length && photo.extension === 'jpg');
    output = photo.data.length;
  }, Number(count));
  emit({ type, bytes: file.size, output, beforeMiB, peakMiB: round(process.resourceUsage().maxRSS / 1024), ...timings });
}

async function attachments() {
  const { GET } = await import(source('app/api/uploads/[...path]/route.ts'));
  const bytes = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#068' } }).jpeg().toBuffer();
  for (const dir of ['id-cards', 'installations']) {
    const folder = join(UPLOAD_DIR, 'pppoe-customers', dir);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'user0.jpg'), bytes, { flag: 'wx' });
  }
  let inserted = 0;
  for (const rows of [100, 1000, 10000]) {
    while (inserted < rows) {
      const data = Array.from({ length: Math.min(250, rows - inserted) }, () => {
        const id = 'user' + inserted++;
        return { id, name: id, username: id, phone: '', password: 'fixture', profileId: 'plan', routerId: router,
          idCardPhoto: '/uploads/pppoe-customers/id-cards/' + id + '.jpg',
          installationPhotos: ['/uploads/pppoe-customers/installations/' + id + '.jpg'] };
      });
      await prisma.pppoeUser.createMany({ data });
    }
    assert.equal(await prisma.pppoeUser.count(), rows);
    for (const dir of ['id-cards', 'installations']) {
      const get = () => GET({ headers: new Headers() }, {
        params: Promise.resolve({ path: ['pppoe-customers', dir, 'user0.jpg'] }),
      });
      const times = await sample(async () => {
        const res = await get();
        assert.equal(res.status, 200);
        assert.ok(bytes.equals(Buffer.from(await res.arrayBuffer())));
      });
      router = 'lab-east';
      assert.equal((await get()).status, 404);
      router = 'lab-west';
      emit({ dir, rows, bytes: bytes.length, ...times });
    }
  }
}

async function backlog() {
  const { processRetryQueue, enqueueFailedSync } = await import(source('server/services/radius/radius-sync-queue.service.ts'));
  const users = await prisma.pppoeUser.findMany({ orderBy: { id: 'asc' }, take: 1000, include: { router: true } });
  for (const user of users) assert.ok(await enqueueFailedSync(user));
  const due = await prisma.radiusSyncQueue.updateMany({ where: { status: 'PENDING' }, data: { nextRetryAt: new Date(0) } });
  assert.equal(due.count, 1000);

  // One normal batch, then contention on exactly the same due rows. Retain
  // the actual 500ms pacing. This is not the production scheduler cadence.
  let finished = 0;
  for (const workers of [1, 4]) {
    const start = performance.now();
    const initial = finished;
    let rounds = 0;
    do {
      const results = await Promise.all(Array.from({ length: workers }, () => processRetryQueue(50)));
      for (const r of results) assert.ok(!r.dead && !r.failed && !r.paused);
      const successes = results.reduce((s, r) => s + r.succeeded, 0);
      assert.ok(successes > 0);
      finished += successes;
      rounds++;
    } while (workers > 1 && finished < 1000);
    emit({ workers, rounds, synced: finished - initial, remaining: 1000 - finished, wallMs: round(performance.now() - start) });
  }
  assert.equal(finished, 1000);
  assert.equal(await prisma.radiusSyncQueue.count({ where: { status: 'SYNCED' } }), 1000);
  for (const table of ['radcheck', 'radusergroup']) {
    const names = await prisma[table].findMany({ where: { nas_identifier: router }, select: { username: true } });
    assert.deepEqual(names.map(r => r.username).sort(), users.map(u => u.username).sort());
  }
  emit({ verified: finished, duplicates: 0 });
}

async function database() {
  const url = new URL(process.env.DATABASE_URL || 'file:/');
  assert.ok(process.env.V24_DISPOSABLE_DB === 'yes' && process.env.TEST_DATABASE_URL === process.env.DATABASE_URL &&
    url.protocol === 'mysql:' && url.hostname === '127.0.0.1' && url.pathname === '/phase01_closure' &&
    !url.search && !url.hash && url.username !== 'root', 'Requires a disposable local phase01_closure');
  const { PrismaClient } = await import('@prisma/client');
  prisma = new PrismaClient({ datasourceUrl: url.href });
  UPLOAD_DIR = await mkdtemp(join(tmpdir(), 'phase01-uploads-'));
  try {
    for (const table of ['pppoeUser', 'router', 'pppoeProfile', 'radiusSyncQueue', 'radcheck', 'radusergroup', 'radreply']) {
      assert.equal(await prisma[table].count(), 0, 'Requires a fresh database');
    }
    await prisma.router.create({ data: { id: router, name: router, shortname: router, secret: 'fixture',
      nasname: '192.0.2.1', ipAddress: '192.0.2.1' } });
    await prisma.pppoeProfile.create({ data: { id: 'plan', name: 'plan', groupName: 'plan', price: 1,
      downloadSpeed: 1, uploadSpeed: 1 } });
    await attachments();
    await backlog();
  } finally {
    await rm(UPLOAD_DIR, { recursive: true, force: true });
    await prisma.$disconnect();
  }
}

async function main([mode, ...args]) {
  if (mode === 'photos') return photos();
  if (mode === 'worker') return worker(...args);
  if (mode === 'database') return database();
  throw Error('Expected photos or database');
}
setImmediate(() => main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; }));
