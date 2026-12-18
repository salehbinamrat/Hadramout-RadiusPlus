// Disposable Debian CI only: real candidate REST hooks and MariaDB, not wire-level RADIUS.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.DATABASE_URL, 'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
const { PrismaClient } = createRequire(import.meta.url)('@prisma/client');
const prisma = new PrismaClient();
const suffix = randomBytes(6).toString('hex');
const legacy = 'ci-legacy-zero-' + suffix;
const finite = 'ci-finite-minute-' + suffix;
const ids = [legacy, finite];
const first = 'ci-first-calendar-' + suffix;
const cleanupIds = [...ids, first];
const host = 'http://127.0.0.1:3001';
const loopback = '127.0.0.1';

async function request(hook, payload, status) {
  const reply = await fetch(host + '/api/radius/' + hook, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': loopback },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(reply.status, status, hook + ' HTTP status');
  return status === 204 ? null : reply.json();
}
const authorize = username => request('authorize', { username, nasIp: loopback }, 200);
const stop = username => request('accounting', { username, nasIp: loopback, statusType: 'Stop' }, 204);
const card = id => prisma.hotspotVoucher.findUniqueOrThrow({
  where: { id }, select: { status: true, profile: { select: { usageDuration: true } } },
});
try {
  if(!await prisma.router.findFirst({where:{nasname:loopback}})){
    await prisma.router.create({data:{id:suffix,name:suffix,shortname:suffix,ipAddress:loopback,nasname:loopback,secret:randomBytes(24).toString('hex')}});
  }
  for (const [id, usageDuration] of [[legacy, 0], [finite, 1]]) {
    await prisma.hotspotProfile.create({ data: {
      id, name: id, costPrice: 0, sellingPrice: 0, speed: '',
      validityUnit: 'DAYS', validityValue: 3, usageDuration, usageDurationUnit: 'MINUTES',
    } });
    await prisma.hotspotVoucher.create({ data: {
      id, code: id, profileId: id, status: 'ACTIVE', voucherType: 'same',
    } });
    // Persist the rows SQL accounting would already have written before the REST hook.
    await prisma.radacct.create({ data: {
      username: id, acctsessionid: id, acctuniqueid: id, nasipaddress: loopback,
      framedipaddress: '127.0.0.2', calledstationid: '', callingstationid: '',
      acctterminatecause: 'User-Request', acctstoptime: new Date(),
      acctsessiontime: 30, acctinputoctets: 1024n, acctoutputoctets: 2048n,
    } });
    await prisma.radacctUsageArchive.create({ data: { username: id, archivedSessionTime: 29 } });
  }
  const full = await authorize(legacy);
  assert.equal(full['control:Cleartext-Password'], legacy);
  // Unlimited connected usage does not cancel the profile's three-day calendar validity.
  assert.equal(full['reply:Session-Timeout'], String(3 * 86400));
  assert.ok(!Object.hasOwn(full, 'control:Auth-Type'));
  const lastSecond = await authorize(finite);
  assert.equal(lastSecond['control:Cleartext-Password'], finite);
  assert.equal(lastSecond['reply:Session-Timeout'], '1');

  await prisma.radacctUsageArchive.updateMany({
    where: { username: { in: ids } }, data: { archivedSessionTime: 30 },
  });
  for (const id of ids) await stop(id);
  await stop(legacy); // An accounting retry must not expire an unlimited card.
  assert.deepEqual(await card(legacy), { status: 'ACTIVE', profile: { usageDuration: 0 } });
  assert.deepEqual(await card(finite), { status: 'EXPIRED', profile: { usageDuration: 1 } });
  assert.equal((await authorize(legacy))['control:Cleartext-Password'], legacy);
  assert.equal((await authorize(finite))['control:Auth-Type'], 'Reject');
  assert.equal(await prisma.radacct.count({ where: { username: { in: ids } } }), 2);
  assert.equal(await prisma.radacctUsageArchive.count({ where: { username: { in: ids } } }), 2);
  // Real authorize hook: a waiting card with 30 days of usage but 24 hours of
  // calendar validity must receive only 24 hours, without premature activation.
  await prisma.hotspotProfile.create({ data: {
    id: first, name: first, costPrice: 0, sellingPrice: 0, speed: '',
    validityUnit: 'HOURS', validityValue: 24,
    usageDuration: 30, usageDurationUnit: 'DAYS',
  } });
  await prisma.hotspotVoucher.create({ data: {
    id: first, code: first, profileId: first, status: 'WAITING', voucherType: 'same',
  } });
  const firstReply = await authorize(first);
  assert.equal(firstReply['control:Cleartext-Password'], first);
  assert.equal(firstReply['reply:Session-Timeout'], '86400');
  assert.deepEqual(await prisma.hotspotVoucher.findUniqueOrThrow({
    where: { id: first },
    select: { status: true, firstLoginAt: true, expiresAt: true },
  }), { status: 'WAITING', firstLoginAt: null, expiresAt: null });
  console.log('PASS: real MariaDB and REST hooks: zero usage duration remains unlimited within calendar validity; finite usage expires at the exact combined live/archive boundary; first login is calendar-bounded without premature activation.');
} finally {
  try {
    await prisma.$transaction([
      prisma.radpostauth.deleteMany({ where: { username: { in: cleanupIds } } }),
      prisma.radacct.deleteMany({ where: { username: { in: cleanupIds } } }),
      prisma.radacctUsageArchive.deleteMany({ where: { username: { in: cleanupIds } } }),
      prisma.hotspotVoucher.deleteMany({ where: { id: { in: cleanupIds } } }),
      prisma.router.deleteMany({where:{id:suffix}}),
      prisma.hotspotProfile.deleteMany({ where: { id: { in: cleanupIds } } }),
    ]);
  } finally { await prisma.$disconnect(); }
}
