#!/bin/bash
# Offline policy exercise only. No real release, no installed supervisor, no changes to refs.
set -euo pipefail
unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY
root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root"
base=e5e629051b36f86463e63521fbc523807d88aef1
panel=d02a6e151296b0f60131f7db7a51be4d70ae8590
radius=e005b0a8f365d3b8843a94fd6dd974e611f400f3
current=$(git rev-parse HEAD)
# Keep exercising the exact old bridge even when the new RADIUS site ships.
# A schema 26 candidate must also be rejected by both older policies.
case "${1:-maintenance-9-to-25-uploads-radius}" in
  maintenance-9-to-25-uploads-radius) tip=$current ;;
  maintenance-9-to-26-uploads-radius)
    tip=9039326e2a0b96be5f6a1c2fe30ec3b658583da5
    git merge-base --is-ancestor "$tip" "$current" ;;
  *) exit 2 ;;
esac
git merge-base --is-ancestor "$radius" "$tip"
git diff --quiet "$radius" "$tip" -- backend/freeradius-config
objects=$(git rev-parse --path-format=absolute --git-path objects)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cp frontend/vps-install/safe-update/verify-approval.mjs backend/src/server/server-update-policy.ts "$tmp/"
git init -q "$tmp/lab"
cd "$tmp/lab"
export GIT_ALTERNATE_OBJECT_DIRECTORIES="$objects" GIT_NO_REPLACE_OBJECTS=1
snapshot() {
    git -c user.name=lab -c user.email=lab@example.invalid commit-tree "$1" -m fixture -p "$2"
}
transition() {
    node --experimental-strip-types "$tmp/verify-approval.mjs" --transition "$@"
}
# Reproduce a 24-migration panel bridge, keeping the exact protected trees.
git read-tree "$base"
git diff-tree --no-commit-id --name-only -r -z "$panel" |
    xargs -0 git ls-tree -r -z "$panel" -- | git update-index -z --index-info
pre_radius=$(snapshot "$(git write-tree)" "$base")
# A 24-migration host still on the old site is not eligible for expansion.
# Model a separately qualified site on the bridge without touching any host.
git restore --staged --source="$radius" -- backend/freeradius-config/sites-{available,enabled}/default
bridge=$(snapshot "$(git write-tree)" "$pre_radius")
git diff --quiet "$bridge" "$radius" -- backend/freeradius-config
candidate=$(snapshot "$(git rev-parse "$tip^{tree}")" "$bridge")
if transition "$base" "$candidate" airmax-24-to-25 -; then exit 1; fi
if transition "$pre_radius" "$candidate" airmax-24-to-25 -; then exit 1; fi
transition "$bridge" "$candidate" airmax-24-to-25 -
if [[ $tip != "$current" ]]; then
    expanded=$(snapshot "$(git rev-parse "$current^{tree}")" "$candidate")
    if transition "$bridge" "$expanded" airmax-24-to-25 -; then exit 1; fi
    if transition "$candidate" "$expanded" unchanged -; then exit 1; fi
    echo 'PASS central RADIUS rejected by the AirMax and routine policies'
fi
if transition "$candidate" "$bridge" airmax-24-to-25 -; then exit 1; fi
# An application rollback retains the expanded schema and current supervisor.
git read-tree "$candidate"
git restore --staged --source="$bridge" -- frontend/src backend/src packages/shared-types/src backend/antenna-worker.ts
restored=$(snapshot "$(git write-tree)" "$candidate")
transition "$candidate" "$restored" unchanged "$bridge"
test -z "$(git diff --name-only "$candidate" "$restored" -- backend/prisma deploy frontend/vps-install/safe-update)"
echo "PASS offline Git policy: direct and old site blocked, maintained bridge accepted, reverse blocked, source restored on expanded schema"
