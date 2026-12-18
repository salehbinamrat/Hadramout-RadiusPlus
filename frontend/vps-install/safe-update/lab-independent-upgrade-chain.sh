#!/usr/bin/env bash
# Read-only source inspection. All writes confined to a new fixture directory.
set -Eeuo pipefail
umask 077
[ "$#" = 5 ] || exit 2
repo=$(realpath "$1"); baseline=$2; worker=$3; panel=$4; out=$5
g() { git -c "safe.directory=$repo" -C "$repo" "$@"; }
fail() { echo "Upgrade chain refused: $*" >&2; exit 1; }
for sha in "$baseline" "$worker" "$panel"; do
  [[ "$sha" =~ ^[a-f0-9]{40}$ ]] || fail "invalid commit identity"
  [ "$(g rev-parse --verify "$sha^{commit}")" = "$sha" ] || fail "commit absent"
done
[ "$(g rev-parse --is-shallow-repository)" = false ] || fail "shallow history"
[ "$(g rev-parse HEAD)" = "$panel" ] || fail "target is not checkout HEAD"
[ "$baseline" != "$worker" ] && [ "$worker" != "$panel" ] && [ "$baseline" != "$panel" ] || fail "distinct releases required"
g merge-base --is-ancestor "$baseline" "$worker" || fail "baseline ancestry"
g merge-base --is-ancestor "$worker" "$panel" || fail "worker ancestry"
protected=(backend/prisma frontend/prisma deploy/freeradius backend/src/server/server-update-policy.ts)
for f in bootstrap.sh worker.sh request.sh db-backup-verify.sh swap-dirs.sh verify-approval.mjs verify-bootstrap.mjs copy-install-config.sh check-install-tree.sh verify-recovery.sh check-origin.sh http-health.sh failure-recover.sh hadramout-update.service hadramout-update-failure-recover.service hadramout-update-recover.service hadramout-update-verify@.service; do
  protected+=("frontend/vps-install/safe-update/$f")
done
g diff --quiet "$baseline" "$worker" -- "${protected[@]}" || fail "protected files changed"
g diff --quiet "$worker" "$panel" -- "${protected[@]}" || fail "protected files changed"
[ ! -e "$out" ] && [ ! -L "$out" ] || fail "output already exists"
mkdir -- "$out"; out=$(realpath "$out")
g bundle create "$out/source.bundle" HEAD
g bundle verify "$out/source.bundle"
git init --bare --quiet "$out/mirror.git"
git -C "$out/mirror.git" fetch --no-tags "$out/source.bundle" HEAD:refs/heads/main
git -C "$out/mirror.git" symbolic-ref HEAD refs/heads/main
git -C "$out/mirror.git" config http.receivepack false
git -C "$out/mirror.git" fsck --full --strict
git clone --quiet --no-local --no-checkout --single-branch --branch main "$out/mirror.git" "$out/replay"
[ "$(git -C "$out/replay" rev-parse refs/remotes/origin/main)" = "$panel" ] || fail "fixture main identity"
git -C "$out/replay" merge-base --is-ancestor "$baseline" "$worker"
git -C "$out/replay" merge-base --is-ancestor "$worker" refs/remotes/origin/main
identity() {
  local sha=$1 tree digest actual
  tree=$(g rev-parse "$sha^{tree}")
  digest=$(g archive --format=tar "$sha" | sha256sum | cut -d" " -f1)
  [ "$(git -C "$out/replay" rev-parse "$sha^{tree}")" = "$tree" ] || fail "tree mismatch"
  actual=$(git -C "$out/replay" archive --format=tar "$sha" | sha256sum | cut -d" " -f1)
  [ "$actual" = "$digest" ] || fail "archive digest mismatch"
  printf '{"commit":"%s","tree":"%s","archiveSha256":"%s"}' "$sha" "$tree" "$digest"
}
old=$(identity "$baseline"); mid=$(identity "$worker"); new=$(identity "$panel")
bundle_digest=$(sha256sum "$out/source.bundle" | cut -d" " -f1)
printf '{"format":"radius2-upgrade-chain-v1","baseline":%s,"workerTarget":%s,"panelTarget":%s,"bundleSha256":"%s","schemaPolicy":"unchanged","gitTransport":"local-bundle-fixture","productionApproved":false,"fullWorkerTested":false,"panelUpdateTested":false}\n' "$old" "$mid" "$new" "$bundle_digest" >"$out/chain.json"
echo 'PASS: independent three-release chain, protected files, bundle and archive identity; no upgrade or production approval.'
