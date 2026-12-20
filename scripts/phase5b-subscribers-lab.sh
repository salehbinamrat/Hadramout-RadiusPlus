#!/bin/bash
# New, migrated, disposable databases only. The notification test replaces both transports.
set -euo pipefail
[[ $# == 1 && $1 =~ ^(b07|b08|b09|subscriber_payment)$ && ${V24_DISPOSABLE_DB:-} == yes ]] || exit 2
name="phase5b_$1"
if [[ $1 == subscriber_payment ]]; then name=radiusplus_subscriber_payment_lab; fi
[[ ${DATABASE_URL:-} == "${TEST_DATABASE_URL:-}" && ${DATABASE_URL:-} == mysql://*@127.0.0.1:*/"$name" ]] || exit 2
cd backend
export TZ=Asia/Aden
case "$1" in
  b07) node node_modules/vitest/vitest.mjs run --config tests/subscriber-notice.lab.config.ts ;;
  b08) node node_modules/vitest/vitest.mjs run --config tests/subscriber-register.lab.config.ts ;;
  b09) node --import tsx tests/session-scope.lab.cjs ;;
  subscriber_payment) node node_modules/vitest/vitest.mjs run --config tests/subscriber-payment.lab.config.ts ;;
esac
