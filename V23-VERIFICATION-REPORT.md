# Hadramout RADIUS 2 — V23 Verification Report

- **Release**: `V23` (`23.0.0`)
- **Verification Environment**: Linux Sandbox VM (`Node.js v24.24.0`, `pnpm v11.21.0`, `Prisma 6.19.3`, `Next.js 16.3.5 Turbopack`)
- **Date**: 2026-12-18

---

## 1. Executed Test Suites (Actual Results)

| Check / Suite | Command Executed | Passed | Failed | Status |
|---|---|---:|---:|---|
| Prisma Schema Validation | `DATABASE_URL=... pnpm --filter @salfanet/backend exec prisma validate` | 1 | 0 | **PASS** |
| Hadramout Branding & Localization Audit | `node frontend/scripts/check-hadramout-branding.mjs` | 115 | 0 | **PASS** |
| Backend Unit & Regression Suite (`*.test.mjs`, incl. `v23-hardening.test.mjs`) | `node --test backend/tests/*.test.mjs` | 167 | 0 | **PASS** |
| Voucher Template Design & Concurrency Suite (`tsx`) | `pnpm --filter @salfanet/backend exec tsx --test tests/voucher-design-validation.test.ts` | 9 | 0 | **PASS** |
| **Total Automated Checks** | | **292** | **0** | **100% PASS** |

### Key Assertions Verified by `backend/tests/v23-hardening.test.mjs`
- **A01**: Confirmed zero active `--accept-data-loss` commands in `frontend/vps-install/install-pm2.sh` and `deploy/deploy.sh`, and confirmed `prisma migrate deploy` is active in both.
- **A02/A04**: Confirmed zero loose `.sql` files in `backend/prisma/migrations/` and verified `20261213120000_hadramout_p0_indexes/migration.sql` contains all 3 idempotent indexes.
- **A08**: Verified `VERSION`, `package.json`, `backend/package.json`, `frontend/package.json`, `getAppVersion()`, and `getReleaseMetadata()` all report `23.0.0` / `V23`.
- **B09/B10**: Verified `resolveVoucherPricing()` accurately distinguishes `historical_snapshot`, `legacy_profile_fallback`, and `unestablished` (`isPriceUnestablished: true`), and verified `summarizeVoucherFinancials()` matches `aggregateVoucherRevenueFromDb()` to the exact unit.
- **C01/C02**: Verified `hotspot.service.ts` and `dashboard/stats/route.ts` use DB-side `groupBy` and `aggregateVoucherRevenueFromDb` with zero unbounded `findMany` scans for stats/revenue.
- **D09**: Verified `saveVoucherTemplate()` rejects invalid `expectedUpdatedAt` (`400 INVALID_TEMPLATE`), rejects stale concurrent saves (`409 TEMPLATE_CONCURRENT_MODIFICATION`), and succeeds when `expectedUpdatedAt` matches.

---

## 2. Production Builds Executed (Actual Results)

All three workspace packages compiled cleanly for production using build-time environment placeholders (`NEXTAUTH_SECRET`, `DATABASE_URL`):

| Package | Command | Result | Notes |
|---|---|---|---|
| `@salfanet/shared-types` | `pnpm --filter @salfanet/shared-types build` | **PASS** | `tsc` exited with code 0 |
| `@salfanet/backend` | `pnpm --filter @salfanet/backend build` | **PASS** | Next.js 16.3.5 Turbopack compiled in 45s; 319 routes + `postbuild.js` succeeded |
| `@salfanet/frontend` | `pnpm --filter @salfanet/frontend build` | **PASS** | Next.js 16.3.5 Turbopack compiled in 11.0s; all admin/agent/collector/customer/technician routes + `postbuild.js` succeeded |

---

## 3. Measured Performance Benchmark (C10)

Executed directly against `backend/src/server/finance/historical-pricing.ts` comparing the V22 full-hydration aggregation pattern (`findMany` returning all matching rows + JS loop) against the V23 DB-side grouped aggregation (`aggregateVoucherRevenueFromDb` transferring only 1 aggregate row + 4 legacy profile group rows = 5 rows total) across 95% snapshotted + 5% legacy vouchers:

| Voucher Count (`N`) | V22 Full Hydration (ms) | V22 Heap Delta (MB) | V22 Rows to Node | V23 Grouped Aggregation (ms) | V23 Heap Delta (MB) | V23 Rows to Node | Exact Total Verified (ر.ي) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1.05 ms | 0.17 MB | 1,000 | **0.339 ms** | **0.018 MB** | **5** | 1,800,000 |
| 10,000 | 8.68 ms | 0.91 MB | 10,000 | **0.217 ms** | **0.007 MB** | **5** | 18,000,000 |
| 50,000 | 9.47 ms | 3.22 MB | 50,000 | **0.074 ms** | **0.007 MB** | **5** | 90,000,000 |
| 100,000 | 15.42 ms | 8.81 MB | 100,000 | **0.083 ms** | **0.006 MB** | **5** | 180,000,000 |

**Note on Benchmark Scope**: This benchmark measures Node.js hydration/aggregation CPU time, heap allocation, and row transfer volume deterministically without a live MariaDB daemon. Full SQL `EXPLAIN` execution plan timing against a populated MariaDB 10.6+/11.x instance with 100,000+ rows requires live Debian/MariaDB qualification (documented in `V23-REMAINING-ISSUES.md`).

---

## 4. Non-Executed Checks (Reported Honestly)

The following checks could **not** be executed in this isolated development container because the required external runtimes/hardware are absent:
- **Flutter SDK / Android APK compilation** (`flutter` / `dart` / Android SDK not installed in VM).
- **Live Debian 12/13 installation & upgrade + MariaDB/FreeRADIUS/Redis end-to-end daemon run** (`freeradius`, `redis-server`, and running `mysqld` daemon not present in VM).
- **Physical MikroTik RouterOS v6/v7 hardware integration** (CoA disconnect, live RADIUS Access-Request/Accounting packets, Hotspot login portal tests).
