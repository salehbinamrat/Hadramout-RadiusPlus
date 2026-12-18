#!/bin/bash
# Lab-only transparent command tracing. Never installed by production bootstrap.
set -u
real=/usr/local/bin/pnpm.lab-real
if [ "$(/bin/hostname)" != hadramout-reboot-lab ] || [ "$(id -un)" != labapp ];then exit 2;fi
if [ "${HADRAMOUT_LAB_PNPM_INNER:-}" = 1 ];then exec "$real" "$@";fi
# Preserve the version probe contract; do not redirect its stdout into a build log.
if [ "$#" = 1 ] && { [ "$1" = --version ] || [ "$1" = -v ]; };then exec "$real" "$@";fi
export HADRAMOUT_LAB_PNPM_INNER=1
umask 077
dir=/home/labapp/.hadramout-build-diagnostics
case "$*" in
  'install --frozen-lockfile') label=install;;
  '--filter @salfanet/shared-types build') label=shared-types;;
  '--filter @salfanet/backend exec prisma generate'|'exec prisma generate') label=prisma-generate;;
  'exec prisma migrate diff '*) label=schema-diff;;
  '--filter @salfanet/backend exec prisma db push --skip-generate') label=fixture-schema;;
  '--filter @salfanet/backend build') label=backend-build;;
  '--filter @salfanet/frontend build') label=frontend-build;;
  *) label=other;;
esac
case "$PWD" in /var/www/.hadramout-stage-*) scope=stage;; /var/www/salfanet-radius*) scope=installed;; *) scope=other;;esac
log=$(mktemp "$dir/$scope-$label-XXXXXXXX.log") || exit 1
# Node fatal reports stay private on the disposable guest; never publish raw JSON.
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--report-on-fatalerror --report-directory=$dir"
printf '%s %s %s start\n' "$(date -u +%FT%TZ)" "$scope" "$label" >>"$dir/summary"
# Preserve the actual exit code; output is retained only on the disposable guest.
# Do not dump raw dependency output from the privileged update service into CI.
# Use the verified Node distribution's headers instead of downloading them
# again during native addon builds. The actual Node version is pinned by setup.
if [ "$label" = install ] && [ -f /usr/local/include/node/node.h ];then
  export npm_config_nodedir=/usr/local
fi
"$real" "$@" >"$log" 2>&1
rc=$?
# Only retry a dependency install once for an explicitly transient network
# failure; never retry integrity, schema, compile or health failures.
if [ "$rc" != 0 ] && [ "$label" = install ] && grep -Eiq 'ETIMEDOUT|ECONNRESET|EAI_AGAIN|ERR_PNPM_FETCH_(429|502|503|504)' "$log" &&
   ! grep -Eiq 'ERR_PNPM_TARBALL_INTEGRITY|ERR_PNPM_LOCKFILE|ERR_PNPM_OUTDATED_LOCKFILE|ENOSPC|EACCES|heap out of memory' "$log";then
  printf '%s %s %s transient-network-retry exit=%s\n' "$(date -u +%FT%TZ)" "$scope" "$label" "$rc" >>"$dir/summary"
  sleep 5
  "$real" "$@" >>"$log" 2>&1
  rc=$?
fi
printf '%s %s %s exit=%s\n' "$(date -u +%FT%TZ)" "$scope" "$label" "$rc" >>"$dir/summary"
if [ "$rc" = 0 ];then rm -f "$log";else printf '%s\n' "$rc" >"$log.exit";fi
printf 'LAB pnpm %s %s exit=%s\n' "$scope" "$label" "$rc"
# Normal initial fixture build may show output as before, but no raw staged logs.
exit "$rc"
