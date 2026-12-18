#!/usr/bin/env bash
set -Eeuo pipefail
tool=$(cd "$(dirname "$0")" && pwd -P)
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
repo="$dir/source"
git init --quiet "$repo"
git -C "$repo" config user.name Fixture
git -C "$repo" config user.email fixture@example.invalid
mkdir -p "$repo/backend/prisma" "$repo/frontend/vps-install/safe-update"
printf 'schema\n' >"$repo/backend/prisma/schema.prisma"
printf 'supervisor\n' >"$repo/frontend/vps-install/safe-update/worker.sh"
printf 'first\n' >"$repo/version"
git -C "$repo" add .
git -C "$repo" commit -qm baseline
baseline=$(git -C "$repo" rev-parse HEAD)
printf 'second\n' >"$repo/version"
git -C "$repo" commit -qam worker
worker=$(git -C "$repo" rev-parse HEAD)
printf 'third\n' >"$repo/version"
git -C "$repo" commit -qam panel
panel=$(git -C "$repo" rev-parse HEAD)
chain() { bash "$tool/lab-independent-upgrade-chain.sh" "$repo" "$@"; }
chain "$baseline" "$worker" "$panel" "$dir/valid"
test -s "$dir/valid/chain.json"
grep -F '"productionApproved":false,"fullWorkerTested":false,"panelUpdateTested":false' "$dir/valid/chain.json"
reject() {
  local output=$4
  if chain "$@"; then echo 'Unexpected accepted invalid chain' >&2; exit 1; fi
  [ ! -e "$output" ]
}
reject "$worker" "$baseline" "$panel" "$dir/reversed"
reject "$baseline" "$baseline" "$panel" "$dir/duplicate"
reject "$baseline" "$worker" "$worker" "$dir/not-head"
reject 0000000000000000000000000000000000000000 "$worker" "$panel" "$dir/missing"
printf 'changed schema\n' >"$repo/backend/prisma/schema.prisma"
git -C "$repo" commit -qam schema-change
reject "$baseline" "$worker" "$(git -C "$repo" rev-parse HEAD)" "$dir/schema"
git -C "$repo" checkout -q --detach "$panel"
printf 'changed supervisor\n' >"$repo/frontend/vps-install/safe-update/worker.sh"
git -C "$repo" commit -qam supervisor-change
reject "$baseline" "$worker" "$(git -C "$repo" rev-parse HEAD)" "$dir/supervisor"
echo 'PASS: bundle round-trip and six negative tests.'
