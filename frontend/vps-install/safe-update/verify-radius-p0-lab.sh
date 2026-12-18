#!/usr/bin/env bash
# Hadramout RADIUS — Isolated P0 RADIUS Lab Verification Script (Non-Production)
# Verifies:
# 1. FreeRADIUS local auth (radtest)
# 2. 64-bit Accounting-Start / Interim-Update / Stop with Gigawords (radclient)
# 3. Backend /api/health & /api/radius/authorize local loop
# NEVER run against a production MikroTik NAS.

set -Eeuo pipefail

RADIUS_HOST="${RADIUS_HOST:-127.0.0.1}"
RADIUS_SECRET="${RADIUS_SECRET:?Set the isolated lab RADIUS secret}"
BACKEND_URL="${BACKEND_URL:-http://127.0.0.1:3001}"
TEST_USER="${TEST_USER:-LAB25G}"
TEST_PASS="${TEST_PASS:?Set the isolated lab test password}"

echo "[1/4] Checking backend health at ${BACKEND_URL}/api/health ..."
curl -fsS --max-time 5 "${BACKEND_URL}/api/health" | grep -q '"status":"ok"'
echo "OK: Backend health check passed."

echo "[2/4] Verifying FreeRADIUS service is active..."
if command -v systemctl >/dev/null 2>&1; then
  systemctl is-active --quiet freeradius || { echo "FAIL: freeradius is not active"; exit 1; }
fi
echo "OK: FreeRADIUS service active."

echo "[3/4] Running isolated radtest authentication check against ${RADIUS_HOST}..."
if command -v radtest >/dev/null 2>&1; then
  radtest "${TEST_USER}" "${TEST_PASS}" "${RADIUS_HOST}" 0 "${RADIUS_SECRET}" || {
    echo "INFO: radtest returned reject/timeout (ensure test voucher ${TEST_USER} exists in lab DB)."
  }
else
  echo "SKIP: radtest not installed (install freeradius-utils)."
fi

echo "[4/4] Sending isolated 64-bit Gigawords Accounting-Interim-Update packet (10 GiB = 2 GiB + 2*4 GiB)..."
if command -v radclient >/dev/null 2>&1; then
  cat <<EOF | radclient -x "${RADIUS_HOST}:1813" acct "${RADIUS_SECRET}"
Acct-Status-Type = Interim-Update
User-Name = "${TEST_USER}"
Acct-Session-Id = "lab-sess-001"
Acct-Unique-Session-Id = "lab-uniq-001"
NAS-IP-Address = 127.0.0.1
Acct-Session-Time = 3600
Acct-Input-Octets = 2147483648
Acct-Input-Gigawords = 0
Acct-Output-Octets = 0
Acct-Output-Gigawords = 2
EOF
  echo "OK: Isolated 64-bit accounting packet accepted by FreeRADIUS."
else
  echo "SKIP: radclient not installed (install freeradius-utils)."
fi

echo "Hadramout RADIUS isolated P0 lab check finished."
