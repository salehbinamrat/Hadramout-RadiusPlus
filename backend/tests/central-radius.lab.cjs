// Use only from radius-post-auth.lab.cjs with an isolated empty Debian fixture.
'use strict';
const assert = require('node:assert/strict');
const { readdirSync, existsSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

module.exports = async function centralLab(db) {
  assert.ok(existsSync('/.dockerenv'));
  assert.deepEqual(readdirSync('/sys/class/net'), ['lo']);
  assert.equal(new URL(process.env.DATABASE_URL).pathname, '/phase_radsql');
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  process.env.NEXTAUTH_SECRET = randomUUID();
  const { generateVouchers, patchVouchers } = require('@/server/services/hotspot.service');
  const { importStock } = require('@/server/services/radius/import-stock');
  const { auditStock } = require('@/server/services/radius/stock-audit');
  const { loginPolicy } = require('@/server/services/radius/login-policy');
  const { recentAttempts } = require('@/server/services/radius/attempts');
  const { readVoucherBalance } = require('@/server/services/radius/voucher-balance');
  const owner = 'loopback-lab',
    scope = { userId: 'test', username: 'user', role: 'SUPER_ADMIN', isGlobal: true, isDenied: false };
  const session = { user: { id: 'test', username: 'user', role: scope.role } };
  const base = { profileId: 'lab-plan', routerId: owner };
  await db.transactionCategory.create({
    data: { id: 'cat-income-hotspot', name: 'Hotspot', type: 'INCOME' },
  });
  await db.hotspotProfile.create({
    data: {
      id: base.profileId,
      name: 'Test',
      sharedUsers: 1,
      costPrice: 0,
      sellingPrice: 500,
      speed: '4M/4M',
      validityUnit: 'DAYS',
      validityValue: 1,
      usageQuota: 8589934592n,
    },
  });
  await db.router.create({
    data: {
      id: 'extra',
      name: 'extra',
      shortname: 'extra',
      ipAddress: '192.0.2.7',
      nasname: '192.0.2.7',
      secret: randomUUID(),
    },
  });
  const { syncVoucherToMikrotik } = require('@/server/services/mikrotik/hotspot-voucher.service');
  const issue = { ...base, batchCode: 'issue-test', quantity: 2, codeLength: 10, extraRouterIds: ['extra'] };
  await db.router.update({ where: { id: 'extra' }, data: { authMode: 'local' } });
  await assert.rejects(generateVouchers(issue, session), /RADIUS/);
  await db.router.update({ where: { id: 'extra' }, data: { authMode: 'radius' } });
  await generateVouchers(issue, session);
  assert.equal((await generateVouchers(issue, session)).replayed, true);
  const first = await db.hotspotVoucher.findFirstOrThrow();
  assert.equal((await syncVoucherToMikrotik(owner, first.id)).success, false);
  assert.equal((await loginPolicy(db, first.code, '192.0.2.7')).kind, 'voucher');
  assert.equal((await loginPolicy(db, first.code, '192.0.2.8')).kind, 'deny');
  for (const extraRouterIds of [[], ['extra']]) {
    const fields = { routerId: owner, extraRouterIds };
    const preview = await patchVouchers([first.id], { ...fields, preview: true }, session, scope);
    await patchVouchers([first.id], { ...fields, snapshot: preview.snapshot }, session, scope);
    assert.equal(
      (await loginPolicy(db, first.code, '192.0.2.7')).kind,
      extraRouterIds.length ? 'voucher' : 'deny',
    );
    await assert.rejects(
      patchVouchers([first.id], { ...fields, preview: true }, session, { ...scope, role: 'STAFF' }),
    );
  }
  const staff = (routerId) => ({ ...scope, isGlobal: false, role: 'STAFF', allowedRouterIds: [routerId] });
  const inspect = (id, who = staff(owner)) => readVoucherBalance(db, who, id);
  assert.equal(await inspect(first.id, staff('extra')), null);
  assert.equal(await inspect(first.id, { ...scope, isDenied: true }), null);
  const unused = await inspect(first.id);
  assert.equal(unused.usedBytes, null);
  assert.equal(unused.remainingBytes, '8589934592');
  assert.ok(!JSON.stringify(unused).includes(first.code));
  const source = {
    ignored: 0,
    repeated: [4],
    cards: [
      { line: 1, code: '001234', voucherType: 'same', password: null },
      { line: 2, code: '001235', voucherType: 'username_only', password: null },
      { line: 3, code: '001236', voucherType: 'different', password: 'fixture-only' },
    ],
  };
  const opts = { ...base, batchCode: 'imp-01', action: 'preview', snapshot: '' };
  const preview = await importStock(scope, opts, source);
  assert.equal(preview.count, 3);
  const commit = { ...opts, snapshot: preview.snapshot, action: 'commit' };
  assert.equal((await importStock(scope, commit, source)).count, 3);
  assert.equal((await importStock(scope, commit, source)).replayed, true);
  assert.equal((await loginPolicy(db, '001234', '192.0.2.7')).kind, 'deny');
  const review = () => auditStock(db, scope, { routerId: owner, action: 'preview', after: '' });
  const repair = (snapshot) =>
    auditStock(db, scope, { routerId: owner, action: 'repair', after: '', snapshot });
  await assert.rejects(
    auditStock(
      db,
      { ...scope, isGlobal: false, allowedRouterIds: ['extra'] },
      { routerId: owner, action: 'preview', after: '' },
    ),
  );
  assert.equal((await review()).healthy, 5);
  await db.radcheck.deleteMany({ where: { username: first.code } });
  const old = await review();
  assert.equal(old.repairable, 1);
  assert.equal(old.differences[0].canRepair, true);
  assert.ok(!JSON.stringify(old).includes(first.code));
  await db.radcheck.create({ data: { username: first.code, attribute: 'Auth-Type', value: 'Reject' } });
  assert.equal((await review()).conflicts, 1);
  await assert.rejects(repair(old.snapshot));
  await db.radcheck.deleteMany({ where: { username: first.code } });
  assert.equal((await repair((await review()).snapshot)).repaired, 1);
  assert.equal((await review()).healthy, 5);
  console.log('Central stock: scope, import, retries, stale preview and additive repair passed');
  // All UDP traffic stays inside the isolated network namespace.
  const call = (op, data, endpoint = '127.0.0.1', timeout = 5, port = 8) =>
    new Promise((resolve, reject) => {
      const proc = spawn(
        'radclient',
        ['-x', '-S', '/run/radius-lab-key', '-r', '1', '-t', String(timeout), endpoint, op],
        { timeout: 8000 },
      );
      let output = '';
      proc.stdout.on('data', (s) => (output += s));
      proc.stderr.on('data', (s) => (output += s));
      proc.on('error', reject);
      proc.on('close', (code) =>
        resolve({
          kind: output.match(/Received ([\w-]+)/)?.[1] ?? (code && /No reply/i.test(output) ? 'timeout' : undefined),
          limits: [...output.matchAll(/Mikrotik-Total-Limit(?:-Gigawords)? = (\d+)/g)].map(m => m[1]),
          tag: output.match(/\bClass = (0x[0-9a-f]+)/i)?.[1],
        }),
      );
      proc.stdin.end(data + '\nNAS-IP-Address = 192.0.2.7\nNAS-Port = ' + port + '\nMessage-Authenticator = 0x00\n');
    });
  const auth = (code, password = code) =>
    call('auth', 'User-Name = "' + code + '"\nUser-Password = "' + password + '"');
  const { fieldCheck } = require('@/server/services/radius/field-check');
  const reviewField = (start = null) => fieldCheck(db, owner, ['127.0.0.1'], start);
  const round = await reviewField();
  const wrongMode = await db.radcheck.create({
    data: { username: first.code, attribute: 'Auth-Type', op: ':=', value: 'Accept' },
  });
  assert.equal((await auth(first.code, 'fixture-wrong')).kind, 'Access-Reject');
  assert.equal((await db.hotspotVoucher.findUniqueOrThrow({ where: { id: first.id } })).firstLoginAt, null);
  await db.radcheck.delete({ where: { id: wrongMode.id } });
  assert.equal(await db.radiusAttempt.count({ where: { outcome: 'INVALID_CREDENTIAL_CONFIG' } }), 1);
  const times = [];
  const opened = [];
  for (const [code, pw] of [
    ['001234', '001234'],
    ['001235', ''],
    ['001236', 'fixture-only'],
  ]) {
    const reply = await auth(code, pw);
    assert.equal(reply.kind, 'Access-Accept');
    assert.match(reply.tag, /^0x4852[0-9a-f]{32}$/i);
    opened.push(reply);
  }
  const acct = (stage, n, tag = opened[0].tag, endpoint, timeout, sid = 'test-alpha') =>
    call(
      'acct',
      'User-Name = "001234"\nAcct-Session-Id = "' + sid + '"\nAcct-Status-Type = ' +
        stage +
        '\nAcct-Input-Gigawords = ' +
        (n ? 1 : 0) +
        '\nAcct-Session-Time = ' +
        n +
        '\nAcct-Input-Octets = ' +
        n +
        '\nAcct-Output-Octets = ' +
        n * 2 +
        (tag ? '\nClass = ' + tag : ''),
      endpoint, timeout,
    );
  assert.equal((await acct('Start', 0, opened[1].tag, undefined, 1)).kind, 'timeout');
  assert.equal(await db.radacct.count({ where: { username: '001234' } }), 0);
  assert.equal(await db.radiusAttempt.count({ where: { accountedAt: { not: null } } }), 0);
  for (const [stage, n] of [
    ['Start', 0],
    ['Interim-Update', 120],
    ['Interim-Update', 60],
    ['Stop', 140],
    ['Stop', 140],
  ]) {
    assert.equal((await acct(stage, n)).kind, 'Accounting-Response');
  }
  for (const echo of [null, '0x1122']) {
    assert.equal((await acct('Interim-Update', 200, echo, undefined, 1)).kind, 'timeout');
  }
  assert.equal((await acct('Start', 0, opened[0].tag, undefined, 1, 'changed')).kind, 'timeout');
  assert.equal(await db.radacct.count({ where: { username: '001234' } }), 1);
  const row = await db.radacct.findFirstOrThrow({ where: { username: '001234' } });
  assert.equal(row.nasipaddress, '127.0.0.1');
  assert.equal(row.acctinputoctets, 4294967436n);
  assert.equal(row.acctoutputoctets, 280n);
  assert.ok(row.acctstoptime);
  const tested = await db.hotspotVoucher.findUniqueOrThrow({ where: { code: '001234' } });
  const measured = await inspect(tested.id);
  assert.equal(measured.uploadBytes, '4294967436');
  assert.equal(measured.downloadBytes, '280');
  assert.equal(measured.remainingBytes, '4294966876');
  assert.equal(measured.activeSessionCount, 0);
  assert.doesNotMatch(JSON.stringify(measured), /001234|127\.0|fixture-only|test-alpha/);
  const { readVoucherUsageSnapshot } = require('@/server/services/radius/radacct-retention');
  const archived = 'archive-only-fixture';
  const archivedInputBytes = 9007199254740993n;
  const totals = {
    archivedInputBytes, archivedOutputBytes: 2n, archivedTotalBytes: archivedInputBytes + 2n,
    archivedSessionTime: 700,
  };
  await db.radacctUsageArchive.createMany({
    data: [archived, row.username].map(username => ({ username, ...totals })),
  });
  try {
    for (const username of [archived, row.username]) {
      const usage = await readVoucherUsageSnapshot(username);
      assert.deepEqual(usage.archivedUsage, totals);
      assert.equal(usage.sessionCount, username === archived ? 0 : 1);
      if (username !== archived) {
        const live = usage.liveUsage;
        assert.equal(live.totalInputBytes, row.acctinputoctets);
        assert.equal(live.totalSessionTimeSeconds, row.acctsessiontime);
        assert.equal(usage.activeSessionCount, 0);
      }
    }
    const archivedBalance = await inspect(tested.id);
    assert.equal(archivedBalance.hasArchive, true);
    assert.equal(archivedBalance.usedBytes, String(archivedInputBytes + 2n + 4294967716n));
    assert.equal(archivedBalance.remainingBytes, '0');
    await db.radacctUsageArchive.update({ where: { username: archived }, data: { archivedTotalBytes: 1n } });
    await assert.rejects(readVoucherUsageSnapshot(archived), /do not reconcile/);
  } finally {
    await db.radacctUsageArchive.deleteMany({ where: { username: { in: [archived, row.username] } } });
  }
  console.log('One SQL read with live + archive, archive only, exact octets and corrupt total passed');
  const evidence = await recentAttempts(db, owner, ['127.0.0.1']);
  assert.equal(evidence.filter((x) => x.accounted && x.stopped && x.declared === '192.0.2.7').length, 1);
  assert.doesNotMatch(JSON.stringify(evidence), /001234|fixture-only/);
  const sample = await reviewField(+round.start);
  assert.equal(sample.truncated, false);
  assert.equal(sample.samples.length, 4);
  assert.equal(sample.samples.filter(s => s.status === 'rejected').length, 1);
  const ended = sample.samples.find(s=>s.status==='ended');
  assert.ok(ended);
  assert.equal(ended.inputBytes, '4294967436');
  assert.equal(ended.outputBytes, '280');
  assert.equal(ended.differentAddress, true);
  assert.ok(!JSON.stringify(sample).includes(row.acctuniqueid));
  assert.ok(!JSON.stringify(sample).includes(opened[0].tag.slice(6)));
  assert.equal((await fieldCheck(db, 'extra', ['192.0.2.7'], +round.start)).samples.length, 0);
  console.log('Field window: isolated source, rejected attempt, full 64-bit counters, opaque references passed');
  const race = await Promise.all([auth(first.code), auth(first.code)]);
  assert.deepEqual(race.map((a) => a.kind).sort(), ['Access-Accept', 'Access-Reject']);
  assert.equal(await db.transaction.count({ where: { reference: 'VOUCHER-' + first.code } }), 1);
  console.log(
    'Class + SQL, different NAS attribute, 64-bit accounting, duplicate Stop and simultaneous use passed',
  );
  let reopened;
  if (process.env.HR_SECONDARY === 'yes') {
    const other = await db.hotspotVoucher.findFirstOrThrow({
      where: { batchCode: 'issue-test', id: { not: first.id } },
    });
    const results = await Promise.all(
      ['127.0.0.1', '127.0.0.1:2812'].map((endpoint) =>
        call('auth', 'User-Name = "' + other.code + '"\nUser-Password = "' + other.code + '"', endpoint),
      ),
    );
    assert.deepEqual(results.map((r) => r.kind).sort(), ['Access-Accept', 'Access-Reject']);
    assert.equal(await db.transaction.count({ where: { reference: 'VOUCHER-' + other.code } }), 1);
    const expiry = (await db.hotspotVoucher.findUniqueOrThrow({ where: { code: '001234' } })).expiresAt;
    const rejoin = await call('auth', 'User-Name = "001234"\nUser-Password = "001234"', '127.0.0.1:2812');
    assert.equal(rejoin.kind, 'Access-Accept');
    reopened = rejoin.tag;
    assert.deepEqual(rejoin.limits, [measured.remainingBytes]);
    assert.deepEqual(
      (await db.hotspotVoucher.findUniqueOrThrow({ where: { code: '001234' } })).expiresAt,
      expiry,
    );
    assert.equal(await db.transaction.count({ where: { reference: 'VOUCHER-001234' } }), 1);
    console.log('Two FreeRADIUS processes: shared admission limit and original expiry, one sale');
  }
  if (process.env.HR_VOLUME === 'yes') {
    const start = Date.now();
    for (let part = 1; part <= 5; part++) {
      const req = {
        ...base,
        batchCode: 'volume',
        prefix: 'B',
        codeLength: 12,
        quantity: 2000,
        totalQuantity: 10000,
        part,
      };
      await generateVouchers(req, session);
      assert.equal((await generateVouchers(req, session)).replayed, true);
    }
    assert.equal(await db.hotspotVoucher.count({ where: { batchCode: 'volume' } }), 10000);
    assert.equal(
      await db.radcheck.count({
        where: {
          username: {
            startsWith: 'B',
            notIn: (await db.hotspotVoucher.findMany({ where: { batchCode: 'issue-test' } })).map(
              (v) => v.code,
            ),
          },
        },
      }),
      10000,
    );
    assert.equal(await db.radusergroup.count(), 10005);
    assert.equal(await db.radgroupreply.count(), 30015);
    console.log('10,000 central cards / 5 parts + retries, exact SQL counts in ms', Date.now() - start);
    const cards = await db.hotspotVoucher.findMany({ where: { batchCode: 'volume' }, take: 10 });
    let accepts = 0;
    for (let i = 0; i < 30; i++) {
      const code = cards[i % 10].code;
      const t = performance.now();
      const res =
        i < 10 ? await auth(code) : i < 20 ? await auth(code, 'fixture-wrong') : await auth('fixture-absent');
      assert.equal(res.kind, i < 10 ? 'Access-Accept' : 'Access-Reject');
      if (i < 10) {
        times.push(performance.now() - t);
        accepts++;
      }
    }
    assert.equal(await db.radiusAttempt.count({ where: { outcome: 'UNKNOWN' } }), 10);
    assert.equal(await db.radiusAttempt.count({ where: { outcome: 'AUTH', voucherId: null } }), 10);
    assert.equal(await db.radpostauth.count({ where: { pass: { not: '' } } }), 0);
    console.log(
      '30 signed replies, accepted',
      accepts,
      'rejected',
      30 - accepts,
      'max accept ms',
      Math.round(Math.max(...times)),
    );

    if (process.env.HR_BURST === 'yes') {
      const stock = await db.hotspotVoucher.findMany({
        where: { batchCode: 'volume', status: 'WAITING' },
        take: 160,
        select: { code: true },
      });
      const window = await reviewField();
      const burst = spawn('python3', ['-B', __dirname + '/central-radius-burst.lab.py'], {
        timeout: 60000,
        stdio: ['pipe', 'inherit', 'inherit'],
      });
      burst.stdin.end(JSON.stringify(stock.map((v) => v.code)));
      assert.equal((await require('node:events').once(burst, 'close'))[0], 0);
      assert.equal(
        await db.radacct.count({
          where: { acctsessionid: { startsWith: 'hr-burst-' }, acctstoptime: { not: null } },
        }),
        160,
      );
      assert.equal(
        await db.radiusAttempt.count({
          where: { voucherId: { not: null }, accountedAt: { not: null }, stoppedAt: { not: null } },
        }),
        161,
      );
      const field = await reviewField(+window.start);
      assert.equal(field.truncated, true);
      assert.equal(field.samples.length, 30);
      assert.equal(field.samples.filter(s=>s.status==='ended').length, 30);
      console.log('160 admissions with 160 persisted Start/Stop pairs and matching Class');
    }

    const samples = async () => {
      const values = [];
      for (let index = 0; index < 60; index++) {
        const start = performance.now();
        assert.equal((await auth('phase5a', 'lab-only-5a')).kind, 'Access-Accept');
        values.push(performance.now() - start);
      }
      return Math.round(values.sort((a, b) => a - b)[56]);
    };
    const incoming = {
      ignored: 0,
      repeated: [],
      cards: Array.from({ length: 2000 }, (_, i) => ({
        line: i + 1,
        code: 'LAB-' + String(i).padStart(6, '0'),
        voucherType: 'same',
        password: null,
      })),
    };
    const input = { ...opts, batchCode: 'parallel-import' };
    const before = await samples();
    const [during, stored] = await Promise.all([
      samples(),
      (async () => {
        const preview = await importStock(scope, input, incoming);
        return importStock(scope, { ...input, action: 'commit', snapshot: preview.snapshot }, incoming);
      })(),
    ]);
    assert.equal(stored.count, 2000);
    const after = await samples();
    console.log(
      '60 PPP authentications per series, p95 ms before, during and after import of 2000',
      before,
      during,
      after,
    );
  }
  if (process.env.HR_DISCONNECT_LAB === 'yes') {
    const { changeVoucherAccess } = require('@/server/services/voucher-access');
    const { once } = require('node:events');
    await db.router.update({
      where: { id: owner },
      data: { secret: require('node:fs').readFileSync('/run/radius-lab-key', 'utf8').trim() },
    });
    // SQL Start times are recorded at second precision.
    await new Promise((resolve) => setTimeout(resolve, 1050));
    const nas = spawn('python3', ['-B', __dirname + '/central-radius-disconnect.lab.py'], {
      timeout: 35000,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const done = once(nas, 'close');
    try {
      const ready = await Promise.race([once(nas.stdout, 'data'), done]);
      assert.equal(String(ready[0]).trim(), 'ready');
      for (const [index, code, sid, ack] of [
        [1, '001235', 'dc-ok', true],
        [2, '001236', 'dc-refused', false],
      ]) {
        const tag = opened[index].tag;
        const card = () => db.hotspotVoucher.findUniqueOrThrow({ where: { code } });
        const { id } = await card();
        const receipt = () => db.radiusAttempt.findUniqueOrThrow({ where: { id: tag.slice(6) } });
        const rows = () => db.radacct.findMany({ where: { username: code, acctsessionid: sid } });
        const sendAccounting = async (stage) => {
          const result = await call('acct', [
            'User-Name = "' + code + '"',
            'Acct-Session-Id = "' + sid + '"',
            'Acct-Status-Type = ' + stage,
            'Class = ' + tag,
            ...(stage === 'Start' ? [] : [
              'Acct-Session-Time = 2', 'Acct-Input-Octets = 456', 'Acct-Output-Octets = 123',
            ]),
          ].join('\n'));
          assert.equal(result.kind, 'Accounting-Response');
        };
        const act = (action, revision) => changeVoucherAccess(scope, { id, action, revision, reason: 'lab' });
        await sendAccounting('Start');
        assert.ok((await receipt()).accountedAt);
        if (ack) {
          // Two operators select the same row, then a pause attempts the same action.
          const { disconnectSelectedVoucher } = require('@/server/services/radius/verified-disconnect');
          const { sendDisconnectRequest } = require('@/server/services/radius/coa.service');
          const [row] = await rows();
          const manual = (router) => disconnectSelectedVoucher(router, row, sendDisconnectRequest);
          assert.equal(await manual('extra'), false);
          const results = await Promise.all([manual(owner), manual(owner)]);
          assert.ok(results.some(Boolean));
          assert.equal((await receipt()).disconnectAck, true);
        }
        const state = ack ? 'awaiting_stop' : 'pending';
        assert.equal((await act('pause', 0)).disconnectState, state);
        assert.equal((await act('retry', 1)).disconnectState, state);
        const heldBalance = await inspect(id);
        assert.equal(heldBalance.status, 'FROZEN');
        assert.equal(heldBalance.activeSessionCount, 1);
        assert.ok(heldBalance.frozenSeconds > 0);
        assert.equal((await receipt()).disconnectAck, ack);
        assert.equal((await receipt()).stoppedAt, null);
        assert.equal((await rows())[0].acctstoptime, null);
        await assert.rejects(act('resume', 1), { code: 'CONFLICT' });
        await sendAccounting('Stop');
        await sendAccounting('Stop');
        const final = await rows();
        assert.equal(final.length, 1);
        assert.ok(final[0].acctstoptime);
        assert.equal(final[0].acctinputoctets, 456n);
        assert.equal(final[0].acctoutputoctets, 123n);
        assert.ok((await receipt()).stoppedAt);
        assert.equal((await receipt()).disconnectAck, ack);
        assert.equal((await card()).disconnectState, 'confirmed');
        assert.equal((await act('resume', 1)).paused, false);
        assert.equal(await db.transaction.count({ where: { reference: 'VOUCHER-' + code } }), 1);
      }
      // First session already consumed a gigaword. A second hits the 8 GiB limit.
      const tag = reopened ?? (await auth('001234')).tag;
      assert.notEqual(tag, opened[0].tag);
      const pair = () => db.radacct.findMany({
        where: { username: '001234', acctsessionid: 'test-alpha' },
        orderBy: { radacctid: 'asc' },
      });
      const quota = (stage, port = 8) => call('acct', [
        'User-Name = "001234"', 'Acct-Session-Id = "test-alpha"', 'Acct-Status-Type = ' + stage,
        'Class = ' + tag,
        ...(stage === 'Start' ? [] : ['Acct-Input-Gigawords = 1', 'Acct-Input-Octets = 100']),
      ].join('\n'), undefined, 3, port);
      assert.equal((await quota('Start')).kind, 'Accounting-Response');
      const replayPeer = process.env.HR_SECONDARY === 'yes' ? '127.0.0.1:2813' : undefined;
      assert.equal((await acct('Stop', 140, opened[0].tag, replayPeer)).kind, 'Accounting-Response');
      const data = await pair();
      assert.equal(data.length, 2);
      assert.notEqual(data[0].acctuniqueid, data[1].acctuniqueid);
      assert.deepEqual(data[0].acctstoptime, row.acctstoptime);
      assert.equal(data[1].acctstoptime, null);
      const started = performance.now();
      for (const port of [8, 11]) {
        assert.equal((await quota('Interim-Update', port)).kind, 'Accounting-Response');
      }
      const proof = () => db.radiusAttempt.findUniqueOrThrow({ where: { id: tag.slice(6) } });
      const accounted = performance.now();
      assert.equal((await proof()).disconnectAck, null);
      assert.equal((await db.hotspotVoucher.findUniqueOrThrow({ where: { code: '001234' } })).status, 'EXPIRED');
      for (let i = 0; i < 100 && (await proof()).disconnectAck === null; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal((await proof()).disconnectAck, true);
      console.log('Two Interim replies before retried Disconnect ACK, elapsed ms',
        Math.round(accounted - started), Math.round(performance.now() - started));
      assert.equal((await proof()).stoppedAt, null);
      assert.equal((await db.hotspotVoucher.findUniqueOrThrow({ where: { code: '001234' } })).status, 'EXPIRED');
      assert.equal((await quota('Stop')).kind, 'Accounting-Response');
      assert.ok((await proof()).stoppedAt);
      const final = await pair();
      assert.equal(final.length, 2);
      assert.ok(final.every(r => r.acctstoptime));
      assert.deepEqual(final.map(r => r.acctinputoctets), [4294967436n, 4294967396n]);
      assert.equal(final.reduce((n, r) => n + r.acctinputoctets + r.acctoutputoctets, 0n), 8589935112n);
      assert.equal(await db.transaction.count({ where: { reference: 'VOUCHER-001234' } }), 1);
      console.log('Reused NAS session ID, late Stop and changed port: 2 rows, 8589935112 bytes, one sale');
      assert.equal((await auth('001234')).kind, 'Access-Reject');
      const expired = await inspect(tested.id);
      assert.equal(expired.status, 'EXPIRED');
      assert.equal(expired.remainingBytes, '0');
      assert.equal(expired.usedBytes, '8589935112');
      assert.equal((await done)[0], 0);
      console.log('UDP ACK/NAK, concurrent manual requests, pause, quota, delayed + duplicate Stops and resume passed');
    } finally {
      if (nas.exitCode === null) nas.kill();
    }
  }
  // Only after other sessions close. Simulate a NAS startup message, never reboot hardware.
  const boot = async (stage, tag, n = 0, sid = 'hr-boot') => {
    const res = await call('acct', [
      'User-Name = "' + first.code + '"', 'Acct-Session-Id = "' + sid + '"',
      'Acct-Status-Type = ' + stage, 'Acct-Input-Octets = ' + n,
      ...(tag ? ['Class = ' + tag] : []),
    ].join('\n'));
    assert.equal(res.kind, 'Accounting-Response');
  };
  const preBoot = race.find(a => a.kind === 'Access-Accept').tag;
  const rebootRows = () => db.radacct.findMany({
    where: { username: first.code, acctsessionid: 'hr-boot' }, orderBy: { radacctid: 'asc' },
  });
  await boot('Start', preBoot);
  await boot('Interim-Update', preBoot, 300);
  assert.equal(await db.radacct.count({ where: { acctstoptime: null } }), 1);
  await new Promise(resolve => setTimeout(resolve, 1050));
  assert.equal((await call('acct', 'Acct-Status-Type = Accounting-On\nAcct-Session-Id = "hr-sys-on"')).kind,
    'Accounting-Response');
  const [closed] = await rebootRows();
  assert.ok(closed.acctstoptime);
  assert.equal(closed.acctterminatecause, 'NAS-Reboot');
  assert.equal((await db.radiusAttempt.findUniqueOrThrow({ where: { id: preBoot.slice(6) } })).stoppedAt, null);
  const rebootSample = (await reviewField(+round.start)).samples.find(s => s.ref === preBoot.slice(-8));
  assert.equal(rebootSample.status, 'reboot');
  assert.equal(rebootSample.inputBytes, null);
  const newLogin = await auth(first.code);
  assert.equal(newLogin.kind, 'Access-Accept');
  const postBoot = newLogin.tag;
  assert.notEqual(postBoot, preBoot);
  await boot('Start', postBoot);
  await boot('Stop', preBoot, 275);
  const both = await rebootRows();
  assert.equal(both.length, 2);
  assert.deepEqual(both[0].acctstoptime, closed.acctstoptime);
  assert.equal(both[1].acctstoptime, null);
  await boot('Interim-Update', postBoot, 80);
  await boot('Interim-Update', postBoot, 80);
  await boot('Stop', postBoot, 80);
  assert.deepEqual((await rebootRows()).map(r => r.acctinputoctets), [300n, 80n]);
  assert.equal(await db.transaction.count({ where: { reference: 'VOUCHER-' + first.code } }), 1);
  console.log('Accounting-On without Stop, new admission on same port and ID, old Stop: 300 + 80 bytes');
  // Simulate an open row originally keyed by stock acct_unique before a site upgrade.
  const oldLogin = await auth(first.code);
  assert.equal(oldLogin.kind, 'Access-Accept');
  await boot('Start', null, 0, 'hr-native');
  const oldWhere = { username: first.code, acctsessionid: 'hr-native' };
  const native = await db.radacct.findFirstOrThrow({ where: oldWhere });
  await db.radiusAttempt.update({
    where: { id: oldLogin.tag.slice(6) },
    data: { sessionKey: native.acctuniqueid, accountedAt: new Date() },
  });
  await boot('Interim-Update', oldLogin.tag, 70, 'hr-native');
  await boot('Stop', oldLogin.tag, 75, 'hr-native');
  const compatible = await db.radacct.findMany({ where: oldWhere });
  assert.equal(compatible.length, 1);
  assert.ok(compatible[0].acctstoptime);
  assert.equal(compatible[0].acctinputoctets, 75n);
  // Ongoing sessions can outlive the trace, but their tagged key remains stable.
  const longLogin = await auth(first.code);
  assert.equal(longLogin.kind, 'Access-Accept');
  await boot('Start', longLogin.tag, 0, 'hr-long');
  await db.radiusAttempt.delete({ where: { id: longLogin.tag.slice(6) } });
  const initial = await readVoucherUsageSnapshot(first.code);
  for (const [stage, n, total] of [
    ['Interim-Update',100,100], ['Interim-Update',150,150], ['Interim-Update',150,150],
    ['Stop',180,180], ['Interim-Update',120,180],
  ]) {
    await boot(stage, longLogin.tag, n, 'hr-long');
    const actual = await readVoucherUsageSnapshot(first.code);
    assert.equal(actual.liveUsage.totalBytes - initial.liveUsage.totalBytes, BigInt(total));
    assert.equal(actual.activeSessionCount, total === 180 ? 0 : 1);
  }
  const long = await db.radacct.findMany({ where: { username: first.code, acctsessionid: 'hr-long' } });
  assert.equal(long.length, 1);
  assert.ok(long[0].acctstoptime);
  assert.equal(long[0].acctinputoctets, 180n);
  const timeline = await inspect(first.id);
  assert.equal(timeline.uploadBytes, '635');
  assert.equal(timeline.activeSessionCount, 0);
  console.log('Balance matches RADIUS limit, archive, paused and expired states, 100/150/150/180/120 and operator scope');
  console.log('Already linked native session + tagged long session after trace deletion passed');
  // Measure truly missing counters separately from a measured zero, and fail
  // closed if a negative row would otherwise be masked by a positive SUM.
  const probe = {
    username: 'probe-lab', nasipaddress: '127.0.0.1', calledstationid: '', callingstationid: '',
    acctterminatecause: '', framedipaddress: '', acctsessionid: 'probe', acctuniqueid: 'probe-a',
  };
  const probeRead = () => readVoucherUsageSnapshot(probe.username);
  await db.radacct.create({ data: { ...probe, acctoutputoctets: 0n } });
  const nullStart = await probeRead();
  assert.equal(nullStart.inputCount, 0);
  assert.equal(nullStart.outputCount, 1);
  const huge = 9223372036854775807n;
  await db.radacct.update({ where: { acctuniqueid: probe.acctuniqueid }, data: { acctinputoctets: huge } });
  await db.radacct.create({ data: { ...probe, acctuniqueid: 'probe-b', acctinputoctets: -1n } });
  await assert.rejects(probeRead, /Invalid accounting/);
  await db.radacct.update({ where: { acctuniqueid: 'probe-b' }, data: { acctinputoctets: huge } });
  await db.radacct.create({ data: { ...probe, acctuniqueid: 'probe-c', acctinputoctets: huge } });
  assert.equal((await probeRead()).liveUsage.totalBytes, huge * 3n);
  await db.radacct.create({ data: { ...probe, acctuniqueid: ' invalid ' } });
  await assert.rejects(probeRead, /Invalid accounting/);
  await db.radacct.deleteMany({ where: { username: probe.username } });
  console.log('SQL: missing vs zero, negative masked by positive, >64-bit SUM, invalid key passed');

  // Isolated clock. No waiting for two hours and no host or database clock changes.
  const { changeVoucherAccess: transition } = require('@/server/services/voucher-access');
  const RealDate = Date;
  const paused = RealDate.now();
  let instant = paused;
  const perform = (action, revision) => transition(scope, { id: first.id, action, revision, reason: 'lab' });
  const readCard = () => db.hotspotVoucher.findUniqueOrThrow({ where: { id: first.id } });
  const revision = (await readCard()).pauseRevision;
  const remaining = 90 * 60000;
  await db.hotspotVoucher.update({ where: { id: first.id }, data: { expiresAt: new Date(paused + remaining) } });
  try {
    globalThis.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [instant])); }
      static now() { return instant; }
    };
    await perform('pause', revision);
    instant += 2 * 3600_000;
    const frozen = await inspect(first.id);
    assert.equal(frozen.frozenSeconds, 5400);
    assert.equal(frozen.remainingBytes, timeline.remainingBytes);
    assert.equal((await auth(first.code)).kind, 'Access-Reject');
    await perform('resume', revision + 1);
    await assert.rejects(perform('resume', revision + 1), { code: 'CONFLICT' });
    assert.equal(+(await readCard()).expiresAt - instant, remaining);
    assert.equal((await inspect(first.id)).remainingBytes, timeline.remainingBytes);
    assert.equal(await db.transaction.count({ where: { reference: 'VOUCHER-' + first.code } }), 1);
  } finally {
    globalThis.Date = RealDate;
  }
  console.log('Two-hour pause: rejected admission, 90 min retained, no duplicate extension or sale');
};
