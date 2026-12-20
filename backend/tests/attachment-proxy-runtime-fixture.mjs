// Candidate server and real Nginx, isolated Debian CI database and temporary files only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, realpath, writeFile, unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const origin = process.argv[2];
const { DATABASE_URL, GITHUB_ACTIONS, NEXTAUTH_SECRET, PM2_HOME, UPLOAD_DIR } = process.env;
assert.equal(GITHUB_ACTIONS, 'true');
assert.equal(origin, 'http://127.0.0.1:18080');
assert.ok(DATABASE_URL === 'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
assert.ok(NEXTAUTH_SECRET && PM2_HOME && UPLOAD_DIR);
assert.equal(UPLOAD_DIR, join(dirname(PM2_HOME), 'uploads'));
assert.equal(await realpath(UPLOAD_DIR), UPLOAD_DIR);
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { encode } = require('next-auth/jwt');
const image = await require('sharp')({
  create: { width: 2, height: 2, channels: 3, background: '#0f7dbb' },
}).jpeg().toBuffer();

const admin = randomUUID();
const account = randomUUID();
const proof = randomUUID();
const identity = 'pppoe-customers/id-cards/' + randomUUID() + '.jpg';
const receipt = 'topup-proofs/topup-' + randomUUID() + '.jpg';
const cookie = 'next-auth.session-token=' + await encode({
  secret: NEXTAUTH_SECRET, maxAge: 300,
  token: { id: admin, username: admin, name: admin, sub: admin, role: 'SUPER_ADMIN' },
});

async function checkAccess(signedIn, expected) {
  for (const path of [identity, receipt]) {
    for (const prefix of ['/uploads/', '/api/uploads/']) {
      const response = await fetch(origin + prefix + path, {
        headers: signedIn ? { cookie } : {}, redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      assert.equal(response.status, expected);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (expected === 200) {
        assert.equal(response.headers.get('content-type'), 'image/jpeg');
        assert.deepEqual(bytes, image);
      } else {
        assert.equal(bytes.length, 0);
      }
    }
  }
}

const db = new PrismaClient();
const written = [];
try {
  for (const path of [identity, receipt]) {
    const file = join(UPLOAD_DIR, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, image, { flag: 'wx' });
    written.push(file);
  }
  await db.adminUser.create({ data: {
    id: admin, username: admin, name: admin, password: 'fixture-no-login', role: 'SUPER_ADMIN', isActive: true,
  } });
  await db.pppoeUser.create({ data: {
    id: account, username: account, name: account, phone: '', password: 'fixture-no-login',
    idCardPhoto: '/uploads/' + identity,
  } });
  await db.topupRequest.create({ data: {
    id: proof, pppoeUserId: account, pppoeUsername: account, requestedBy: account,
    amount: 100, paymentMethod: 'CASH', proofPath: '/uploads/' + receipt,
  } });

  await checkAccess(false, 404);
  await checkAccess(true, 200);
  await checkAccess(false, 404);
  await db.adminUser.update({ where: { id: admin }, data: { isActive: false } });
  await checkAccess(true, 404);
  console.log('PASS: real identity and top-up files through both Nginx URLs, signed access, anonymous denial and immediate revocation.');
} finally {
  await db.topupRequest.deleteMany({ where: { id: proof } });
  await db.pppoeUser.deleteMany({ where: { id: account } });
  await db.adminUser.deleteMany({ where: { id: admin } });
  await db.$disconnect();
  for (const file of written) await unlink(file);
}
