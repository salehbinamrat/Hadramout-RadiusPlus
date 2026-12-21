#!/bin/bash
# Fixed-format commit, digest and (for panel requests) operation and actor identifiers.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
umask 077
STATE=/var/lib/hadramout-update
[ "$(id -u)" = 0 ] && [[ "$#" = 2 || "$#" = 4 ]] || exit 2
[[ "$1" =~ ^[a-f0-9]{40}$ && "$2" =~ ^[a-f0-9]{64}$ ]] || exit 2
[ -f /etc/hadramout-update/app-user ] && [ -d "$STATE/private" ] || exit 1
LIB=/usr/local/lib/hadramout-update
operation=${3:-$(tr -d '-' </proc/sys/kernel/random/uuid)}
actor=${4:-$(printf 'terminal:%s' "${SUDO_UID:-0}" | sha256sum | cut -d' ' -f1)}
[[ "$operation" =~ ^[a-f0-9]{32}$ && "$actor" =~ ^[a-f0-9]{64}$ ]] || exit 2
exec 9>"$STATE/private/request.lock"
flock -n 9 || exit 1
[ ! -e "$STATE/private/expansion.pending" ] && [ ! -e "$STATE/private/swap.journal" ] && [ ! -e "$STATE/private/v24.journal" ] || exit 1
case "$(systemctl show -p ActiveState --value hadramout-update.service)" in
  inactive|failed) ;; *) exit 1;; esac
# Reject a request still waiting for service start.
if [ -f "$STATE/status.json" ] && grep -q '"phase":"running"' "$STATE/status.json"; then exit 1; fi
node --experimental-strip-types --no-warnings "$LIB/journal.mjs" accept "$operation" "$actor" "$1" "$2"
tmp=$(mktemp "$STATE/private/request.XXXXXX")
printf '%s\n%s\n%s\n' "$1" "$2" "$operation" >"$tmp"
mv -T "$tmp" "$STATE/private/request"
tmp=$(mktemp "$STATE/.status.XXXXXX")
printf '{"operationId":"%s","phase":"running","step":"preflight","targetCommit":"%s","startedAt":%s}\n' "$operation" "$1" "$(date +%s)" >"$tmp"
chmod 644 "$tmp"
mv -T "$tmp" "$STATE/status.json"
sync -f "$STATE"
if ! systemctl start --no-block hadramout-update.service; then
  tmp=$(mktemp "$STATE/.status.XXXXXX")
  printf '{"operationId":"%s","phase":"error","step":"preflight","targetCommit":"%s","errorCode":"preflight"}\n' "$operation" "$1" >"$tmp"
  chmod 644 "$tmp"
  mv -T "$tmp" "$STATE/status.json"
  node --experimental-strip-types --no-warnings "$LIB/journal.mjs" finish "$operation"
  sync -f "$STATE"
  exit 1
fi
