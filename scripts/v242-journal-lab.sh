#!/bin/bash
# Use only an empty ephemeral container. No production state or shared secrets mounted.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
docker run --rm -i --network none -v "$PWD/frontend/vps-install/safe-update/journal.mjs:/lab/journal.mjs:ro" -v "$PWD/backend/src/server/server-update-policy.ts:/lab/server-update-policy.ts:ro" node:24-bookworm-slim bash -se <<'FIXTURE'
set -Eeuo pipefail
umask 077
dir=/var/lib/hadramout-update
mkdir -p "$dir/private"
cd "$dir"
op=$(printf %032d 1); next=$(printf %032d 2)
hash=$(printf %064d 3); head=$(printf %040d 4)
logjob(){ node --no-warnings /lab/journal.mjs "$@"; }
accept(){ logjob accept "$1" "$hash" "$head" "$hash"; }
accept "$op"
if accept "$op" 2>/dev/null; then exit 1; fi
printf '{"operationId":"%s","phase":"running","step":"backup","targetCommit":"%s"}' "$op" "$head" >status.json
if accept "$next" 2>/dev/null; then exit 1; fi
printf '{"operationId":"%s","phase":"error","step":"rollback","targetCommit":"%s","errorCode":"rollback"}' "$op" "$head" >status.json
if accept "$next" 2>/dev/null; then exit 1; fi
printf '{"operationId":"%s","phase":"error","step":"rollback","targetCommit":"%s","errorCode":"recovered","internal":"xyz"}' "$op" "$head" >status.json
logjob finish "$op"
logjob finish "$op"
[ "$(stat -c %a history.json)" = 644 ]
[ "$(stat -c %a "private/op-$op.json")" = 600 ]
node --no-warnings --input-type=module -e 'import {readFileSync} from "node:fs"; import {publicUpdateStatus} from "/lab/server-update-policy.ts"; const v=JSON.parse(readFileSync("history.json")); if(v.length!==1 || !publicUpdateStatus(v[0]).recovered || v[0].actor || v[0].internal)process.exit(1)'
accept "$next"
echo 'PASS journal: replay, running, recovery guard, retry, redaction, deduplication and file permissions'
FIXTURE
