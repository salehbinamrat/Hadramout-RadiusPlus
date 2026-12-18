# Hadramout RADIUS 2 — V23 Remaining Issues & Live Qualification Checklist

- **Release**: `V23` (`23.0.0`)
- **Date**: 2026-12-18

This document transparently lists every item from the V23 Engineering Improvement Directive that requires a live staging server, Flutter/Android build toolchain, or physical MikroTik hardware before final production rollout. No unexecuted check is claimed as passed.

---

## 1. Environment-Blocked Qualifications (Not Executable in Isolated Sandbox)

1. **A12 — Isolated Debian Staging Qualification (Clean Install + Upgrade + Rollback)**
   - **Blocker**: No running MariaDB server daemon, FreeRADIUS daemon (`freeradius`/`radiusd`), systemd, or PM2 service manager in the development sandbox.
   - **Required Staging Action**:
     1. Snapshot a clean Debian 12/13 VM with MariaDB 10.6+/11.x, FreeRADIUS 3.x, Node.js 20/24, pnpm, and Nginx.
     2. Seed representative production data (vouchers, profiles, radcheck, radacct, invoices, resellers, card templates with uploaded images).
     3. Run `prisma migrate deploy` (verifying `20261213120000_hadramout_p0_indexes` applies cleanly without data loss) and test `frontend/vps-install/safe-update/worker.sh` backup, restore verification, and forced-failure automatic rollback.

2. **B03–B08 — Live FreeRADIUS & MikroTik RouterOS v6/v7 Integration Tests**
   - **Blocker**: No physical MikroTik RouterOS v6/v7 router or live FreeRADIUS UDP 1812/1813/3799 listeners in the sandbox.
   - **Required Staging Action**:
     1. Test all 3 voucher auth modes (username-only, username=password, username+different password) against RouterOS v6 and v7 Hotspot.
     2. Verify first-use activation (`firstLoginAt` / `expiresAt`) does not reset on reconnect.
     3. Verify expired/suspended vouchers receive `Access-Reject` and active sessions disconnect via CoA (`radclient` / UDP 3799).
     4. Confirm zero RADIUS vouchers are duplicated into `/ip/hotspot/user` or `/ppp/secret` under RADIUS-only mode.

3. **C04 & C10 — Live MariaDB `EXPLAIN` Plan Verification at 100k+ Rows**
   - **Blocker**: No live MariaDB daemon in sandbox.
   - **Required Staging Action**:
     - Run `EXPLAIN` on `radacct` quota/active-session queries and `hotspot_vouchers` grouped stats after `20261213120000_hadramout_p0_indexes` is applied to confirm index utilization (`idx_radacct_user_stop_start`, `idx_hotspot_vouchers_status_expires`).

4. **D11 — Flutter Mobile App APK Builds & Device Testing**
   - **Blocker**: `flutter`, `dart`, and Android Gradle SDK are not installed in this VM.
   - **Required Staging Action**:
     - Build release APKs for all 5 apps (`admin_app`, `agent_app`, `collector_app`, `customer_app`, `technician_app`) with `--dart-define=API_BASE_URL=https://<your-domain>` and verify login, QR voucher printing, Arabic RTL layout, and server URL switching on Android devices.

---

## 2. Minor Non-Blocking Technical Observations for Future Releases (V24+)

- **Next.js 16 `middleware` deprecation warning in `frontend`**: During `pnpm --filter @salfanet/frontend build`, Next.js 16.3.5 logs a non-blocking deprecation notice recommending migrating `frontend/src/middleware.ts` to `proxy.ts` (as already done in `backend/src/proxy.ts`). Left untouched in V23 to avoid any regression in NextAuth/session routing without live browser E2E verification.
- **TypeScript strict build check (`ignoreBuildErrors: true`)**: Both `backend/next.config.ts` and `frontend/next.config.ts` retain `typescript.ignoreBuildErrors: true` from upstream; enabling strict `tsc --noEmit` across all legacy routes is recommended as a dedicated V24 cleanup milestone.
