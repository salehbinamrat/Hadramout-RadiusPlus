#!/usr/bin/env bash
# Disposable phase 5A guest only. Run from the root of this checkout.
set +x
set -euo pipefail
umask 077
[[ "$#" == 1 && ( "$1" == seed || "$1" == check ) ]] || exit 2
[[ "$EUID" == 0 && "$(hostname)" == radiusplus-5a && -e /run/phase5a-lab ]] || {
  echo "Login check requires the isolated phase 5A guest." >&2
  exit 2
}
exec node scripts/phase5a/login.mjs "$1"
