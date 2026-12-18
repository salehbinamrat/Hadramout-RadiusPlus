#!/usr/bin/env bash
# =============================================================================
# Hadramout-Radius2 — Field Verification 02: FreeRADIUS Daemon & radtest
# =============================================================================
# Safe verification of FreeRADIUS service status and real radtest auth check.
# NEVER exits 0 when preconditions or binaries are missing:
#   exit 0 = Real FreeRADIUS daemon + real radtest Access-Accept verified
#   exit 2 = Preconditions missing / skipped (NOT passed)
#   exit 1 = Verification failed
# =============================================================================
set -euo pipefail

RADIUS_HOST="${RADIUS_HOST:-127.0.0.1}"
RADIUS_PORT="${RADIUS_PORT:-1812}"
RADIUS_SECRET="${RADIUS_SECRET:-}"
TEST_VOUCHER_USER="${TEST_VOUCHER_USER:-}"
TEST_VOUCHER_PASS="${TEST_VOUCHER_PASS:-$TEST_VOUCHER_USER}"

echo "=== [02] FreeRADIUS Daemon & radtest Verification ==="

if ! command -v radtest >/dev/null 2>&1; then
  echo "[BLOCKED] radtest binary not installed on this host — cannot execute live RADIUS authentication test." >&2
  exit 2
fi

if command -v systemctl >/dev/null 2>&1; then
  SERVICE_STATE="$(systemctl is-active freeradius 2>/dev/null || true)"
  echo "[INFO] systemd freeradius state: ${SERVICE_STATE:-unknown}"
  if [[ "$SERVICE_STATE" != "active" ]]; then
    echo "[FAIL] freeradius systemd service is not active (${SERVICE_STATE:-unknown})." >&2
    exit 1
  fi
else
  echo "[WARN] systemctl not available; continuing with direct radtest check."
fi

if [[ -z "$RADIUS_SECRET" || -z "$TEST_VOUCHER_USER" ]]; then
  echo "[BLOCKED] Missing RADIUS_SECRET or TEST_VOUCHER_USER — refusing to report success without a real radtest." >&2
  echo "Usage: RADIUS_SECRET=<secret> TEST_VOUCHER_USER=<voucher_code> $0" >&2
  exit 2
fi

if [[ "${RADIUS_SECRET,,}" == "secret123" ]]; then
  echo "[FAIL] Refusing to test with insecure default secret 'secret123'." >&2
  exit 1
fi

echo "[INFO] Sending Access-Request to ${RADIUS_HOST}:${RADIUS_PORT} for user '${TEST_VOUCHER_USER}'..."
OUTPUT="$(radtest "$TEST_VOUCHER_USER" "$TEST_VOUCHER_PASS" "${RADIUS_HOST}:${RADIUS_PORT}" 0 "$RADIUS_SECRET" 2>&1 || true)"
echo "$OUTPUT"

if grep -q "Access-Accept" <<<"$OUTPUT"; then
  echo "[PASS] FreeRADIUS returned Access-Accept."
  exit 0
fi

echo "[FAIL] FreeRADIUS did not return Access-Accept." >&2
exit 1
