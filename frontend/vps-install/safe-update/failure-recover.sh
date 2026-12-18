#!/bin/bash
# Independent systemd OnFailure handler, outside the failed update cgroup.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
umask 077
[ "$(id -u)" = 0 ] || exit 1
STATE=/var/lib/hadramout-update
PRIVATE=$STATE/private
# Serialize with request acceptance; never recover a newly queued update.
exec 9>"$PRIVATE/request.lock"
flock -w 20 9
[ "$(systemctl show -p ActiveState --value hadramout-update.service)" = failed ] || exit 0
jobs=$(systemctl list-jobs --no-legend --no-pager)
if awk '$2=="hadramout-update.service"{found=1} END{exit !found}' <<<"$jobs"; then exit 0;fi
if [ ! -f "$PRIVATE/swap.journal" ]; then
  [ -f "$STATE/status.json" ] && grep -q '"phase":"running"' "$STATE/status.json" || exit 0
fi
# The actual worker separately acquires worker.lock and verifies recovery.
exec /bin/bash /usr/local/lib/hadramout-update/worker.sh --recover
