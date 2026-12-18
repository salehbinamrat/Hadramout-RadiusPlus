#!/usr/bin/env bash
# =============================================================================
# Hadramout-Radius2 — Field Verification 03: RouterOS Read-Only API & CoA Check
# =============================================================================
# Explicitly distinguishes TCP port reachability from real RouterOS API login
# and real CoA Disconnect-ACK.
#   exit 0 = Real RouterOS API auth (+ CoA if requested) verified
#   exit 2 = Preconditions missing / skipped (NOT passed)
#   exit 1 = Verification failed
# =============================================================================
set -euo pipefail

ROUTER_HOST="${ROUTER_HOST:-}"
ROUTER_API_PORT="${ROUTER_API_PORT:-8728}"
ROUTER_API_USER="${ROUTER_API_USER:-}"
ROUTER_API_PASS="${ROUTER_API_PASS:-}"
ROUTER_COA_PORT="${ROUTER_COA_PORT:-3799}"
ROUTER_COA_SECRET="${ROUTER_COA_SECRET:-}"
COA_TEST_USER="${COA_TEST_USER:-}"

echo "=== [03] RouterOS Read-Only API & CoA Verification ==="

if [[ -z "$ROUTER_HOST" ]]; then
  echo "[BLOCKED] ROUTER_HOST is not set — cannot test a live MikroTik router." >&2
  exit 2
fi

# 1. TCP reachability check ONLY (never treated as authentication)
if timeout 3 bash -c "</dev/tcp/${ROUTER_HOST}/${ROUTER_API_PORT}" 2>/dev/null; then
  echo "[INFO] TCP port ${ROUTER_HOST}:${ROUTER_API_PORT} is reachable (network check only, NOT API auth)."
else
  echo "[FAIL] Cannot reach TCP ${ROUTER_HOST}:${ROUTER_API_PORT}." >&2
  exit 1
fi

# 2. Real RouterOS API read-only authentication check
if [[ -z "$ROUTER_API_USER" || -z "$ROUTER_API_PASS" ]]; then
  echo "[BLOCKED] ROUTER_API_USER / ROUTER_API_PASS not provided — TCP open is NOT equivalent to RouterOS API auth." >&2
  exit 2
fi

NODE_BIN="${NODE_BIN:-node}"
if ! command -v "$NODE_BIN" >/dev/null 2>&1; then
  echo "[BLOCKED] node binary not available to run RouterOS API read-only check." >&2
  exit 2
fi

"$NODE_BIN" -e '
const { RouterOSAPI } = require("./backend/node_modules/node-routeros");
(async () => {
  const conn = new RouterOSAPI({
    host: process.env.ROUTER_HOST,
    port: Number(process.env.ROUTER_API_PORT || 8728),
    user: process.env.ROUTER_API_USER,
    password: process.env.ROUTER_API_PASS,
    timeout: 5,
  });
  await conn.connect();
  const identity = await conn.write("/system/identity/print");
  const resource = await conn.write("/system/resource/print");
  conn.close();
  console.log("[PASS] RouterOS API read-only auth verified:", JSON.stringify({
    identity: identity?.[0]?.name || "unknown",
    version: resource?.[0]?.version || "unknown",
  }));
})().catch((err) => {
  console.error("[FAIL] RouterOS API auth failed:", err.message);
  process.exit(1);
});
'

# 3. Optional real CoA Disconnect-Request / Disconnect-ACK check
if [[ -n "$COA_TEST_USER" ]]; then
  if ! command -v radclient >/dev/null 2>&1; then
    echo "[BLOCKED] radclient binary not installed — cannot verify CoA Disconnect-ACK." >&2
    exit 2
  fi
  if [[ -z "$ROUTER_COA_SECRET" ]]; then
    echo "[BLOCKED] ROUTER_COA_SECRET missing — cannot verify CoA Disconnect-ACK." >&2
    exit 2
  fi
  COA_OUT="$(printf "User-Name = \"%s\"\n" "$COA_TEST_USER" | radclient -x "${ROUTER_HOST}:${ROUTER_COA_PORT}" disconnect "$ROUTER_COA_SECRET" 2>&1 || true)"
  echo "$COA_OUT"
  if grep -q "Disconnect-ACK" <<<"$COA_OUT"; then
    echo "[PASS] RouterOS CoA Disconnect-ACK received."
  else
    echo "[FAIL] RouterOS did not return Disconnect-ACK." >&2
    exit 1
  fi
else
  echo "[INFO] COA_TEST_USER not set — CoA Disconnect-ACK check not requested in this run."
fi

exit 0
