// Run from backend in a freshly migrated offline Debian lab. See RADIUS-SQL-AR.md.
'use strict';
const assert = require('node:assert/strict');
const { existsSync, readdirSync } = require('node:fs');
const { createServer } = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');

async function run() {
  assert.ok(existsSync('/.dockerenv'));
  assert.deepEqual(readdirSync('/sys/class/net'), ['lo']);
  assert.equal(process.env.ANTENNA_DISPOSABLE, 'yes');
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.protocol, 'mysql:');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase_radsql');
  assert.equal(url.search + url.hash, '');
  // This isolated HTTP harness has no Next request lifecycle. Flush the
  // same after() callbacks when each individual HTTP response finishes.
  const { AsyncLocalStorage } = require('node:async_hooks');
  const current = new AsyncLocalStorage();
  const jobs = new Set();
  const next = require('next/server');
  const { NextRequest } = next;
  const savedAfter = next.after;
  next.after = run => current.getStore().once('finish', () => {
    const job = Promise.resolve().then(run);
    jobs.add(job);
    job.finally(() => jobs.delete(job));
  });
  const { prisma: db } = require('@/server/db/client');
  const routes = new Map([
    ['/api/radius/authorize', require('@/app/api/radius/authorize/route').POST],
    ['/api/radius/post-auth', require('@/app/api/radius/post-auth/route').POST],
    ['/api/radius/accounting', require('@/app/api/radius/accounting/route').POST],
  ]);
  const outcomes = [];
  let holdBeforeAccept = false;
  const server = createServer(async (req, res) => {
    const handler = routes.get(req.url);
    if (!handler || req.method !== 'POST') return res.writeHead(404).end();
    try {
      const parts = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > 16384) return res.writeHead(413).end();
        parts.push(part);
      }
      // The standalone test pauses only the seeded subscriber after PAP
      // succeeded, before the application's final decision. Never time this.
      if (holdBeforeAccept && req.url === '/api/radius/post-auth') {
        holdBeforeAccept = false;
        const held = await db.pppoeUser.updateMany({
          where: { id: 'loopback-lab', username: 'phase5a', status: 'active' }, data: { status: 'suspended' },
        });
        assert.equal(held.count, 1);
      }
      const response = await current.run(res, handler, new NextRequest('http://127.0.0.1:3001' + req.url, {
        method: 'POST', headers: req.headers, body: Buffer.concat(parts),
      }));
      outcomes.push([req.url.split('/').pop(), response.status]);
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
    } catch {
      res.writeHead(500).end();
    }
  });
  try {
    for (const model of ['router','pppoeUser','hotspotVoucher','radacct','radcheck','radpostauth']) {
      assert.equal(await db[model].count(), 0, 'Use an empty migrated fixture');
    }
    const id = 'loopback-lab', username = 'phase5a', password = 'lab-only-5a';
    await db.router.create({ data: {
      id, name: id, shortname: id, nasname: '127.0.0.1', ipAddress: '127.0.0.1', secret: randomUUID(),
    } });
    await db.pppoeUser.create({ data: { id, routerId: id, username, password, name: id, phone: '' } });
    await db.radcheck.create({ data: { username, attribute: 'Cleartext-Password', op: ':=', value: password, nas_identifier: id } });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(3001, '127.0.0.1', resolve);
    });
    const { stdout } = await promisify(execFile)('bash', [__dirname + '/radius-post-auth.lab.sh'], {timeout: 45000});
    const accepted = [['authorize', 204], ['post-auth', 204]];
    assert.deepEqual(outcomes, [
      ...accepted, ...accepted, ['authorize', 200], ['post-auth', 204], ['authorize', 200], ['post-auth', 204], ...accepted,
      ...Array.from({length:4}, () => ['accounting', 204]),
    ]);
    process.stdout.write(stdout);
    if(process.env.HR_CENTRAL_LAB==='yes') return await require('./central-radius.lab.cjs')(db);
    if (process.env.ANTENNA_LAB_SHARED === 'yes') {
      outcomes.length = 0;
      const compare = require('./antennas/shared-load.cjs');
      console.log(JSON.stringify(await compare(db, outcomes)));
    } else {
      outcomes.length = 0;
      holdBeforeAccept = true;
      const late = await promisify(execFile)('bash',
        [__dirname + '/radius-post-auth.lab.sh', '--late-hold'], { timeout: 20000 });
      assert.equal(holdBeforeAccept, false);
      assert.deepEqual(outcomes, [['authorize', 204], ['post-auth', 200], ...accepted]);
      process.stdout.write(late.stdout);
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await Promise.all(jobs);
    next.after = savedAfter;
    await db.$disconnect();
  }
}
run().catch(() => { console.error('Isolated RADIUS SQL/REST test failed'); process.exitCode = 1; });
