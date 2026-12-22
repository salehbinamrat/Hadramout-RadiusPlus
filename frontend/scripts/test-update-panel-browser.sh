#!/bin/bash
set -Eeuo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 2
root=$(cd "$(dirname "$0")/../.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
npm install --prefix "$tmp" --no-audit --no-fund --no-save --package-lock=false esbuild@0.25.12 playwright@1.58.2 react@19.2.1 react-dom@19.2.1 @tanstack/react-query@5.101.4 lucide-react@0.548.0
"$tmp/node_modules/.bin/playwright" install --with-deps chromium
cp "$root/frontend/scripts/update-panel-browser.mjs" "$tmp/test.mjs"
node "$tmp/test.mjs" "$root"
cp "$root/frontend/scripts/voucher-editor-browser.mjs" "$tmp/voucher-test.mjs"
node "$tmp/voucher-test.mjs" "$root"
cp "$root/frontend/scripts/tunnel-browser.mjs" "$tmp/tunnel-test.mjs"
node "$tmp/tunnel-test.mjs" "$root"
cp "$root/frontend/scripts/starlink-browser.mjs" "$tmp/starlink-test.mjs"
node "$tmp/starlink-test.mjs" "$root"
cp "$root/frontend/scripts/antennas-browser.mjs" "$tmp/antennas-test.mjs"
node "$tmp/antennas-test.mjs" "$root"
cp "$root/frontend/scripts/portal-links-browser.mjs" "$tmp/portal-links.mjs"
node "$tmp/portal-links.mjs" "$root"
