/**
 * Real Isolated MariaDB Live Integration Verification — Hadramout-Radius2 v4
 *
 * Executed against a real isolated MariaDB instance (DATABASE_URL provided by runner).
 * Verifies:
 *   1. nas.secret has NO 'secret123' default after schema/migration
 *   2. HotspotProfile & VoucherTemplate (with raster PNG background + profile link)
 *      create, update, disconnect, and reload cleanly with zero data loss
 *   3. Multi-owner router+area intersection, immutable historical voucher pricing,
 *      and exact SQL COUNT(DISTINCT hv.id) for Auth-Type := Reject
 *   4. Real 25,000-voucher bulk insert in MariaDB + persistent VoucherPrintJobManager
 *      creation, mid-job simulated server restart, and 50-chunk resumption with 25,000/25,000 exact match
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  buildOperatorScope,
  buildPppoeScopeWhere,
  intersectRouterScope,
} from '../src/server/auth/tenant-scope.ts';
import {
  snapshotVoucherPrices,
  resolveVoucherPricing,
} from '../src/server/finance/historical-pricing.ts';
import { VoucherPrintJobManager } from '../src/server/services/voucher-print-job.service.ts';

const require = createRequire(import.meta.url);
const { PrismaClient, Prisma } = require('../node_modules/@prisma/client');

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

async function main() {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be set for live MariaDB test');
  const startTime = Date.now();

  let prisma = new PrismaClient();
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hadramout-mariadb-pj-'));

  try {
    await prisma.$connect();
    console.log('[LiveMariaDB] Connected to isolated MariaDB instance.');

    // ------------------------------------------------------------------
    // 1. Verify nas.secret has NO 'secret123' column default
    // ------------------------------------------------------------------
    const cols = await prisma.$queryRaw`
      SELECT COLUMN_DEFAULT
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'nas'
        AND COLUMN_NAME = 'secret'
    `;
    assert.equal(cols.length, 1, 'nas.secret column must exist');
    assert.notEqual(cols[0].COLUMN_DEFAULT, 'secret123', 'nas.secret must not default to secret123');
    console.log('[PASS 1/4] nas.secret default verified (no secret123):', cols[0].COLUMN_DEFAULT);

    // ------------------------------------------------------------------
    // 2. Packages & VoucherTemplates (with raster background + profile link) + restart reload
    // ------------------------------------------------------------------
    const tplId = crypto.randomUUID();
    const profId = crypto.randomUUID();

    await prisma.voucherTemplate.create({
      data: {
        id: tplId,
        name: 'قالب حضرموت الذهبي - اختبار فعلي',
        htmlTemplate: `<div class="card" style="background-image:url('${TINY_PNG_DATA_URL}')">{{code}} - {{price}}</div>`,
        isDefault: true,
        isActive: true,
      },
    });

    await prisma.hotspotProfile.create({
      data: {
        id: profId,
        name: 'باقة 500 ريال - 24 ساعة',
        costPrice: 400,
        resellerFee: 100,
        sellingPrice: 500,
        speed: '4M/4M',
        groupProfile: 'hadramout_4m',
        sharedUsers: 1,
        validityValue: 24,
        validityUnit: 'HOURS',
        voucherTemplateId: tplId,
      },
    });

    // Update template & profile
    await prisma.voucherTemplate.update({
      where: { id: tplId },
      data: { name: 'قالب حضرموت الذهبي المحدّث' },
    });
    await prisma.hotspotProfile.update({
      where: { id: profId },
      data: { speed: '6M/6M' },
    });

    // Simulate restart by disconnecting & creating fresh PrismaClient
    await prisma.$disconnect();
    prisma = new PrismaClient();
    await prisma.$connect();

    const reloadedProfile = await prisma.hotspotProfile.findUnique({
      where: { id: profId },
      include: { voucherTemplate: true },
    });
    assert.ok(reloadedProfile, 'Reloaded profile must exist');
    assert.equal(reloadedProfile.speed, '6M/6M');
    assert.equal(reloadedProfile.voucherTemplateId, tplId);
    assert.equal(reloadedProfile.voucherTemplate?.name, 'قالب حضرموت الذهبي المحدّث');
    assert.ok(reloadedProfile.voucherTemplate?.htmlTemplate.includes(TINY_PNG_DATA_URL));
    console.log('[PASS 2/4] HotspotProfile & VoucherTemplate (raster + link) persisted across fresh connection.');

    // ------------------------------------------------------------------
    // 3. Multi-Owner Isolation + Historical Pricing + Exact SQL Reject Count
    // ------------------------------------------------------------------
    const rA1 = crypto.randomUUID();
    const rB1 = crypto.randomUUID();
    const areaA = crypto.randomUUID();
    const areaB = crypto.randomUUID();
    const pppProfId = crypto.randomUUID();

    await prisma.router.createMany({
      data: [
        { id: rA1, name: 'Router-Owner-A', nasname: '10.10.1.1', shortname: 'ra1', ipAddress: '10.10.1.1', secret: 'strong_secret_a1_9988' },
        { id: rB1, name: 'Router-Owner-B', nasname: '10.10.2.1', shortname: 'rb1', ipAddress: '10.10.2.1', secret: 'strong_secret_b1_7766' },
      ],
    });
    await prisma.pppoeArea.createMany({
      data: [
        { id: areaA, name: 'تريم - الغرف' },
        { id: areaB, name: 'سيئون - المركز' },
      ],
    });
    await prisma.pppoeProfile.create({
      data: { id: pppProfId, name: 'برودباند 8 ميجا', price: 12000, downloadSpeed: 8, uploadSpeed: 4, groupName: 'ppp_8m' },
    });
    await prisma.pppoeUser.createMany({
      data: [
        { id: crypto.randomUUID(), username: 'user_a_match', password: 'pw1', profileId: pppProfId, routerId: rA1, areaId: areaA, name: 'عميل أ مطابق', phone: '' },
        { id: crypto.randomUUID(), username: 'user_a_wrong_area', password: 'pw2', profileId: pppProfId, routerId: rA1, areaId: areaB, name: 'عميل منطقة أخرى', phone: '' },
        { id: crypto.randomUUID(), username: 'user_b_other', password: 'pw3', profileId: pppProfId, routerId: rB1, areaId: areaB, name: 'عميل ب', phone: '' },
      ],
    });

    const ownerAScope = buildOperatorScope({
      id: 'owner-a',
      username: 'owner_a',
      role: 'ADMIN',
      isActive: true,
      areaId: areaA,
      collectorRouterIds: [rA1],
    });
    const pppoeWhereA = buildPppoeScopeWhere(ownerAScope);
    assert.equal(pppoeWhereA.allowed, true);
    const visiblePppoeA = await prisma.pppoeUser.findMany({ where: pppoeWhereA.where });
    assert.equal(visiblePppoeA.length, 1);
    assert.equal(visiblePppoeA[0].username, 'user_a_match');

    // Historical price snapshot survives profile price edit
    const snap = snapshotVoucherPrices({ costPrice: 400, resellerFee: 100, sellingPrice: 500 });
    const soldVoucherId = crypto.randomUUID();
    await prisma.hotspotVoucher.create({
      data: {
        id: soldVoucherId,
        code: 'HIST500A',
        profileId: profId,
        routerId: rA1,
        status: 'ACTIVE',
        firstLoginAt: new Date(),
        ...snap,
      },
    });
    await prisma.hotspotProfile.update({
      where: { id: profId },
      data: { costPrice: 900, resellerFee: 300, sellingPrice: 1200 },
    });
    const fetchedSold = await prisma.hotspotVoucher.findUnique({
      where: { id: soldVoucherId },
      include: { profile: true },
    });
    const resolved = resolveVoucherPricing(fetchedSold);
    assert.equal(resolved.sellingPrice, 500, 'Historical snapshot price must remain 500 after profile edited to 1200');
    assert.equal(resolved.isHistoricalSnapshot, true);

    // Exact SQL COUNT(DISTINCT hv.id) for disabled vouchers (Auth-Type := Reject)
    await prisma.hotspotVoucher.create({
      data: { id: crypto.randomUUID(), code: 'REJ_B_01', profileId: profId, routerId: rB1, status: 'WAITING', ...snap },
    });
    await prisma.radcheck.createMany({
      data: [
        { username: 'HIST500A', attribute: 'Auth-Type', op: ':=', value: 'Reject' },
        { username: 'REJ_B_01', attribute: 'Auth-Type', op: ':=', value: 'Reject' },
      ],
    });
    const rejectedForOwnerA = await prisma.$queryRaw(Prisma.sql`
      SELECT COUNT(DISTINCT hv.id) AS cnt
      FROM hotspot_vouchers hv
      INNER JOIN radcheck rc
        ON rc.username = hv.code
       AND rc.attribute = 'Auth-Type'
       AND rc.value = 'Reject'
      WHERE 1 = 1
      AND hv.routerId IN (${Prisma.join(ownerAScope.allowedRouterIds)})
    `);
    assert.equal(Number(rejectedForOwnerA[0].cnt), 1, 'Owner A must see strictly 1 disabled voucher on router A1');
    console.log('[PASS 3/4] Multi-owner router+area intersection, immutable pricing (500 vs 1200), and exact SQL Reject count verified on MariaDB.');

    // ------------------------------------------------------------------
    // 4. REAL 25,000 Vouchers in MariaDB + Persistent Print Job Restart Resumption
    // ------------------------------------------------------------------
    const BATCH_CODE = 'LIVE-25K-BATCH';
    const TOTAL_25K = 25_000;
    const INSERT_CHUNK = 2_500;
    const tInsertStart = Date.now();
    for (let offset = 0; offset < TOTAL_25K; offset += INSERT_CHUNK) {
      const batchRows = [];
      for (let i = 0; i < INSERT_CHUNK; i++) {
        const n = offset + i + 1;
        batchRows.push({
          id: crypto.randomUUID(),
          code: `H25K${String(n).padStart(6, '0')}`,
          password: `P${String(n).padStart(6, '0')}`,
          batchCode: BATCH_CODE,
          profileId: profId,
          routerId: rA1,
          status: 'WAITING',
          ...snap,
        });
      }
      await prisma.hotspotVoucher.createMany({ data: batchRows });
    }
    const insertMs = Date.now() - tInsertStart;

    const dbRows = await prisma.hotspotVoucher.findMany({
      where: { batchCode: BATCH_CODE, ...(intersectRouterScope(ownerAScope, rA1, 'routerId').where) },
      select: { code: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    assert.equal(dbRows.length, TOTAL_25K, 'MariaDB must hold all 25,000 inserted vouchers');

    const mgr1 = new VoucherPrintJobManager({ storeDir });
    const { job } = mgr1.createJob({
      ownerUserId: 'owner-a',
      operatorScope: ownerAScope,
      voucherCodes: dbRows.map((r) => r.code),
      routerId: rA1,
      batchCode: BATCH_CODE,
      format: 'csv',
      chunkSize: 500,
      idempotencyKey: 'live-25k-idem-1',
    });
    assert.equal(job.totalVouchers, 25_000);
    assert.equal(job.totalChunks, 50);

    // Render chunks 0..9 against real MariaDB
    const exportedCodes = new Set();
    for (let idx = 0; idx < 10; idx++) {
      const { codes } = mgr1.getChunkSlice(job.id, idx, 'owner-a', ownerAScope);
      const found = await prisma.hotspotVoucher.findMany({
        where: { routerId: rA1, code: { in: codes } },
        select: { code: true },
      });
      assert.equal(found.length, codes.length, `Chunk ${idx} must have zero missing vouchers`);
      for (const r of found) exportedCodes.add(r.code);
      mgr1.markChunkResult(job.id, idx, { ok: true });
    }

    // Simulate process restart (fresh manager + fresh DB connection)
    await prisma.$disconnect();
    prisma = new PrismaClient();
    await prisma.$connect();
    const mgr2 = new VoucherPrintJobManager({ storeDir });
    const resumed = mgr2.getJob(job.id, 'owner-a', ownerAScope);
    assert.equal(resumed.completedChunks, 10);
    assert.equal(resumed.pendingChunks, 40);

    for (let idx = 10; idx < 50; idx++) {
      const { codes } = mgr2.getChunkSlice(job.id, idx, 'owner-a', ownerAScope);
      const found = await prisma.hotspotVoucher.findMany({
        where: { routerId: rA1, code: { in: codes } },
        select: { code: true },
      });
      assert.equal(found.length, codes.length, `Resumed chunk ${idx} must have zero missing vouchers`);
      for (const r of found) exportedCodes.add(r.code);
      mgr2.markChunkResult(job.id, idx, { ok: true });
    }

    const doneJob = mgr2.getJob(job.id, 'owner-a', ownerAScope);
    assert.equal(doneJob.status, 'completed');
    assert.equal(doneJob.completedChunks, 50);
    assert.equal(exportedCodes.size, 25_000);
    console.log(
      `[PASS 4/4] Real MariaDB 25,000-voucher insert (${insertMs}ms) + persistent restart resumption (50/50 chunks, 25,000/25,000 unique) verified in ${Date.now() - startTime}ms total.`,
    );
  } finally {
    await prisma.$disconnect().catch(() => {});
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[LiveMariaDB] FAILED:', err);
  process.exit(1);
});
