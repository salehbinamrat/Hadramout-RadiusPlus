#!/bin/bash
# Only synthetic fixtures. The caller owns the five isolated, migrated databases.
set -euo pipefail
[[ $# == 1 && $1 =~ ^b0[1-5]$ && ${V24_DISPOSABLE_DB:-} == yes ]] || exit 2
[[ ${DATABASE_URL:-} == "${TEST_DATABASE_URL:-}" && ${DATABASE_URL:-} == mysql://*@127.0.0.1:*/phase5b_"$1" ]] || exit 2
cd backend
export TZ=Asia/Aden
case "$1" in
  b01) node node_modules/vitest/vitest.mjs run --config tests/topup-request.lab.config.ts ;;
  b02) node --conditions=react-server --import tsx --test tests/payment-receipts.lab.cjs ;;
  b03) node node_modules/vitest/vitest.mjs run --config tests/expense-repeat.lab.config.ts ;;
  b04) node node_modules/vitest/vitest.mjs run --config tests/package-upgrade.lab.config.ts ;;
  b05) node --conditions=react-server --import tsx --test tests/agent-dashboard.lab.cjs ;;
esac
