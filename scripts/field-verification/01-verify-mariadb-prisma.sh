#!/usr/bin/env bash
# ==============================================================================
# Hadramout-Radius2 — Field Verification 01: MariaDB & Prisma Schema Check
# Usage: DATABASE_URL="mysql://user:pass@127.0.0.1:3306/radius" ./01-verify-mariadb-prisma.sh
# Safe read-only verification (with optional --apply-migrations flag)
# ==============================================================================
set -euo pipefail

APPLY_MIGRATIONS=false
if [[ "${1:-}" == "--apply-migrations" ]]; then
  APPLY_MIGRATIONS=true
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "[ERROR] DATABASE_URL is not set. Export DATABASE_URL before running." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

echo "=== [1/4] Checking MariaDB / MySQL Client Connectivity ==="
if command -v mysql >/dev/null 2>&1; then
  echo "[OK] mysql client found: $(mysql --version)"
else
  echo "[WARN] mysql CLI not found; falling back to Prisma check only."
fi

echo "=== [2/4] Checking Prisma Migration Status ==="
cd "${REPO_ROOT}/backend"
npx prisma migrate status

if [[ "${APPLY_MIGRATIONS}" == "true" ]]; then
  echo "=== [3/4] Applying Pending Prisma Migrations ==="
  npx prisma migrate deploy
else
  echo "=== [3/4] Skipping migrate deploy (pass --apply-migrations to apply) ==="
fi

echo "=== [4/4] Verifying Core RADIUS & Billing Tables (Read-Only) ==="
node - << 'EOF'
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
(async () => {
  try {
    const [routers, vouchers, profiles, radchecks, activeSessions] = await Promise.all([
      prisma.router.count(),
      prisma.hotspotVoucher.count(),
      prisma.hotspotProfile.count(),
      prisma.radcheck.count(),
      prisma.radacct.count({ where: { acctstoptime: null } }),
    ]);
    console.log(JSON.stringify({
      ok: true,
      routers,
      hotspotProfiles: profiles,
      hotspotVouchers: vouchers,
      radcheckEntries: radchecks,
      activeSessions,
      checkedAt: new Date().toISOString(),
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
})().catch((err) => {
  console.error('[FAIL] Database verification failed:', err.message);
  process.exit(1);
});
EOF

echo "[PASS] MariaDB & Prisma verification completed."
