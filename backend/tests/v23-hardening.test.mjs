import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getAppVersion, getReleaseMetadata } from '../src/server/app-version.ts';
import {
  resolveVoucherPricing,
  summarizeVoucherFinancials,
  aggregateVoucherRevenueFromDb,
} from '../src/server/finance/historical-pricing.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

describe('V23 Package A — Data Protection, Migrations & Version Management', () => {
  it('A01: production install/deploy scripts never execute prisma db push --accept-data-loss', () => {
    const scripts = [
      path.join(repoRoot, 'frontend/vps-install/install-pm2.sh'),
      path.join(repoRoot, 'deploy/deploy.sh'),
    ];
    for (const file of scripts) {
      const content = fs.readFileSync(file, 'utf8');
      const activeLines = content
        .split('\n')
        .filter((line) => !line.trim().startsWith('#'));
      const activeBody = activeLines.join('\n');
      assert.equal(
        activeBody.includes('--accept-data-loss'),
        false,
        `${path.basename(file)} must not execute --accept-data-loss`
      );
      assert.equal(
        activeBody.includes('prisma migrate deploy'),
        true,
        `${path.basename(file)} must execute prisma migrate deploy`
      );
    }
  });

  it('A02/A04: prisma migrations directory has no loose .sql files and includes P0 indexes migration', () => {
    const migDir = path.join(repoRoot, 'backend/prisma/migrations');
    const entries = fs.readdirSync(migDir, { withFileTypes: true });
    const looseSql = entries.filter((e) => e.isFile() && e.name.endsWith('.sql'));
    assert.deepEqual(looseSql.map((e) => e.name), []);

    const p0IndexMigration = path.join(
      migDir,
      '20261213120000_hadramout_p0_indexes',
      'migration.sql'
    );
    assert.equal(fs.existsSync(p0IndexMigration), true);
    const sql = fs.readFileSync(p0IndexMigration, 'utf8');
    assert.match(sql, /idx_radacct_user_stop_start/);
    assert.match(sql, /idx_radacct_stoptime_id/);
    assert.match(sql, /idx_hotspot_vouchers_status_expires/);
  });

  it('A08: unified V24 version identifier across VERSION, package.json files, and getReleaseMetadata()', () => {
    const versionFile = fs.readFileSync(path.join(repoRoot, 'VERSION'), 'utf8').trim();
    assert.match(versionFile, /^24\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    assert.ok(Number(versionFile.split('.')[1]) > 0 || Number(versionFile.split('.')[2]) >= 3);
    for (const rel of ['package.json', 'backend/package.json', 'frontend/package.json']) {
      const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, rel), 'utf8'));
      assert.equal(pkg.version, versionFile, `${rel} should match VERSION`);
    }
    assert.equal(getAppVersion(repoRoot), versionFile);
    const meta = getReleaseMetadata(repoRoot);
    assert.equal(meta.version, versionFile);
    assert.equal(meta.releaseTag, 'V24');
  });
});

describe('V23 Package B — Historical Pricing Provenance & Unified Aggregation', () => {
  it('B09: distinguishes historical_snapshot and unestablished even with a current profile without fabricating prices', () => {
    const snap = resolveVoucherPricing({
      snapshotCostPrice: 400,
      snapshotSellingPrice: 500,
      snapshotResellerFee: 100,
      profile: { costPrice: 900, sellingPrice: 1200, resellerFee: 300 },
    });
    assert.equal(snap.sellingPrice, 500);
    assert.equal(snap.isHistoricalSnapshot, true);
    assert.equal(snap.priceSource, 'historical_snapshot');
    assert.equal(snap.isPriceUnestablished, false);

    const legacy = resolveVoucherPricing({
      snapshotSellingPrice: null,
      profile: { costPrice: 400, sellingPrice: 500, resellerFee: 100 },
    });
    assert.equal(legacy.sellingPrice, null);
    assert.equal(legacy.isHistoricalSnapshot, false);
    assert.equal(legacy.priceSource, 'unestablished');
    assert.equal(legacy.isPriceUnestablished, true);

    const unestablished = resolveVoucherPricing({
      snapshotCostPrice: null,
      snapshotSellingPrice: null,
      snapshotResellerFee: null,
      profile: null,
    });
    assert.equal(unestablished.sellingPrice, null);
    assert.equal(unestablished.isHistoricalSnapshot, false);
    assert.equal(unestablished.priceSource, 'unestablished');
    assert.equal(unestablished.isPriceUnestablished, true);
  });

  it('B10/C03: summarizeVoucherFinancials and aggregateVoucherRevenueFromDb produce identical totals', async () => {
    const vouchers = [
      { snapshotCostPrice: 400, snapshotSellingPrice: 500, snapshotResellerFee: 100, profile: { costPrice: 800, sellingPrice: 1000, resellerFee: 200 } },
      { snapshotCostPrice: 400, snapshotSellingPrice: 500, snapshotResellerFee: 100, profile: { costPrice: 800, sellingPrice: 1000, resellerFee: 200 } },
      { snapshotSellingPrice: null, profile: { costPrice: 200, sellingPrice: 300, resellerFee: 100 } },
      { snapshotSellingPrice: null, profile: null },
    ];
    const inMemory = summarizeVoucherFinancials(vouchers);
    assert.deepEqual(inMemory, {
      count: 4,
      totalSellingPrice: 1000,
      totalCostPrice: 800,
      totalResellerFee: 200,
      historicalSnapshotCount: 2,
      legacyFallbackCount: 0,
      unestablishedCount: 2,
    });

    let transactionCalls=0;
    const mockPrisma = {
      $transaction(operations, options) {
        assert.deepEqual(options,{isolationLevel:'RepeatableRead'});
        assert.equal(operations.length,2);
        transactionCalls++;
        return Promise.all(operations);
      },
      hotspotVoucher: {
        aggregate: async () => ({
          _count: { _all: 4 },
          _sum: { snapshotSellingPrice: 1000, snapshotCostPrice: 800, snapshotResellerFee: 200 },
        }),
        count: async ({where}) => {
          assert.equal(where.AND[1].OR.length, 3);
          return 2;
        },
      },
    };
    const fromDb = await aggregateVoucherRevenueFromDb(mockPrisma, {});
    assert.equal(transactionCalls,1);
    assert.deepEqual(fromDb, inMemory);
  });
});

describe('V23 Package C — DB-Side Grouped Stats Verification', () => {
  it('C01/C02: hotspot.service.ts and dashboard/stats/route.ts avoid unbounded findMany for stats/revenue', () => {
    const hs = fs.readFileSync(
      path.join(repoRoot, 'backend/src/server/services/hotspot.service.ts'),
      'utf8'
    );
    const filters = fs.readFileSync(
      path.join(repoRoot, 'backend/src/server/services/voucher-list-filters.ts'), 'utf8'
    );
    assert.match(hs, /voucherSummary\(tx, selection\)/);
    assert.match(filters, /GROUP BY v\.status/);
    assert.match(filters, /BIT_XOR/);
    assert.equal(hs.includes('vouchersForValue'), false);

    const ds = fs.readFileSync(
      path.join(repoRoot, 'backend/src/app/api/dashboard/stats/route.ts'),
      'utf8'
    );
    assert.match(ds, /aggregateVoucherRevenueFromDb/);
    assert.match(ds, /prisma\.pppoeUser\.groupBy/);
    assert.equal(ds.includes('soldVouchersByAgent'), false);
  });
});

describe('V23 Package D — Voucher Template Optimistic Concurrency Guard', () => {
  it('D09: voucher-template-save.ts enforces expectedUpdatedAt optimistic concurrency', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'backend/src/lib/voucher-template-save.ts'),
      'utf8'
    );
    assert.match(src, /expectedUpdatedAt/);
    assert.match(src, /TEMPLATE_CONCURRENT_MODIFICATION/);
    assert.match(src, /Serializable/);
  });
});

describe('V23 Extended Hardening — Agent Dashboard, System Release Info & Template UI Concurrency', () => {
  it('B11/C03/C05: agent/dashboard/route.ts uses DB-side historical snapshot aggregation and bounded pagination', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'backend/src/app/api/agent/dashboard/route.ts'),
      'utf8'
    );
    assert.match(src, /aggregateVoucherRevenueFromDb/);
    assert.match(src, /prisma\.hotspotVoucher\.groupBy/);
    assert.match(src, /Math\.min\(200/);
    assert.equal(src.includes('allVouchersForStats'), false);
  });

  it('A08: admin/system/info and health routes expose unified V24 release metadata', () => {
    const infoSrc = fs.readFileSync(
      path.join(repoRoot, 'backend/src/app/api/admin/system/info/route.ts'),
      'utf8'
    );
    assert.match(infoSrc, /getReleaseMetadata/);
    assert.match(infoSrc, /releaseTag/);

    const healthSrc = fs.readFileSync(
      path.join(repoRoot, 'backend/src/app/api/health/route.ts'),
      'utf8'
    );
    assert.match(healthSrc, /getReleaseMetadata/);
    assert.match(healthSrc, /releaseTag/);
  });

  it('D09 UI: hotspot template designer sends expectedUpdatedAt on template updates', () => {
    const uiSrc = fs.readFileSync(
      path.join(repoRoot, 'frontend/src/app/admin/hotspot/template/page.tsx'),
      'utf8'
    );
    assert.match(uiSrc, /expectedUpdatedAt:\s*editingTemplate\.updatedAt/);
  });
});
