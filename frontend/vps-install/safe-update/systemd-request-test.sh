#!/bin/bash
# Real systemd lifecycle on a disposable hosted CI runner, not a production VM.
# Request, boot recovery and directory restoration use production implementations.
# The running update itself is simulated, so no release is approved or installed.
set -Eeuo pipefail
umask 077
[ "$(id -u)" = 0 ] && [ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 2
[ "$(ps -p 1 -o comm=)" = systemd ] && [ ! -e /var/www/salfanet-radius ] || exit 2
ROOT=$(pwd -P)
[ -n "${GITHUB_WORKSPACE:-}" ] && [ "$ROOT" = "$(realpath "$GITHUB_WORKSPACE")" ] || exit 2
tool="$ROOT/frontend/vps-install/safe-update"
STATE=/var/lib/hadramout-update
PRIVATE=$STATE/private
LIB=/usr/local/lib/hadramout-update
CONFIG=/etc/hadramout-update
REQUEST=/usr/local/sbin/hadramout-update-request
units=(hadramout-update.service hadramout-update-failure-recover.service hadramout-update-recover.service hadramout-update-verify@.service)
[ ! -e "$STATE" ] && [ ! -e "$LIB" ] && [ ! -e "$CONFIG" ] && [ ! -e "$REQUEST" ] || exit 2
for unit in "${units[@]}"; do
  [ ! -e "/etc/systemd/system/$unit" ] || exit 2
done
# 'nobody' exists on hosted runners and cannot be used for privileged commands.
id nobody >/dev/null
fixture_paths=()
cleanup() {
  if [ -n "${app_user:-}" ]; then systemctl stop "hadramout-update-verify@$app_user.service" >/dev/null 2>&1 || true;fi
  systemctl stop hadramout-update.service hadramout-update-failure-recover.service hadramout-update-recover.service hadramout-update-verify@nobody.service >/dev/null 2>&1 || true
  for unit in "${units[@]}"; do rm -f -- "/etc/systemd/system/$unit";done
  rm -f -- "$REQUEST"
  if [ "${#fixture_paths[@]}" -gt 0 ];then rm -rf -- "${fixture_paths[@]}";fi
  rm -rf -- "$STATE" "$LIB" "$CONFIG"
  systemctl daemon-reload >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'echo "systemd fixture failed at line $LINENO" >&2; systemctl status hadramout-update.service --no-pager || true; journalctl -u hadramout-update.service -n 30 --no-pager || true' ERR
install -d -m 755 "$LIB" "$STATE" "$CONFIG"
install -d -m 700 "$PRIVATE"
# Real worker requires an existing home, including on the no-journal path.
# Use the existing non-root CI runner account rather than altering 'nobody'.
app_user=$(stat -c %U "$ROOT")
[[ "$app_user" =~ ^[a-z_][a-z0-9_-]*$ ]] && [ "$app_user" != root ]
app_home=$(getent passwd "$app_user" | cut -d: -f6)
[ -d "$app_home" ]
printf '%s\n' "$app_user" >"$CONFIG/app-user"
# Use the same journal, policy and recovery helpers that bootstrap installs.
install -m 755 "$tool/journal.mjs" "$tool/verify-deployment.sh" "$LIB/"
install -m 644 "$ROOT/backend/src/server/server-update-policy.ts" "$LIB/server-update-policy.ts"
install -m 755 "$tool/request.sh" "$REQUEST"
install -m 755 "$tool/worker.sh" "$LIB/actual-worker.sh"
install -m 755 "$tool/http-health.sh" "$LIB/http-health.sh"
install -m 755 "$tool/verify-recovery.sh" "$LIB/verify-recovery.sh"
install -m 755 "$tool/swap-dirs.sh" "$LIB/swap-dirs.sh"
install -m 755 "$tool/failure-recover.sh" "$LIB/failure-recover.sh"
# Preserve exact service and recovery unit files. The worker fixture holds the
# real worker lock and delegates recovery to the unmodified production worker.
cat >"$LIB/worker.sh" <<'WORKER'
#!/bin/bash
set -Eeuo pipefail
P=/var/lib/hadramout-update/private
if [ "$#" -gt 0 ]; then exec /bin/bash /usr/local/lib/hadramout-update/actual-worker.sh "$@";fi
exec 8>"$P/worker.lock"
flock -n 8
touch "$P/started"
while [ ! -e "$P/finish" ]; do sleep .2;done
# Deliberately exit without a status transition, like an interrupted preflight.
exit 17
WORKER
chmod 755 "$LIB/worker.sh"
for unit in "${units[@]}"; do install -m 644 "$tool/$unit" "/etc/systemd/system/$unit";done
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/hadramout-update.service /etc/systemd/system/hadramout-update-recover.service /etc/systemd/system/hadramout-update-failure-recover.service
a=$(printf '%040d' 1)
b=$(printf '%040d' 2)
digest=$(printf '%064d' 3)
assert_status() {
  python3 - "$STATE/status.json" "$1" "$2" "$3" <<'PY'
import json,sys
with open(sys.argv[1]) as f: v=json.load(f)
assert v["phase"]==sys.argv[2],v
assert v["targetCommit"]==sys.argv[3],v
if sys.argv[4]: assert v["errorCode"]==sys.argv[4],v
PY
}
wait_started() {
  for _ in $(seq 1 100); do [ ! -e "$PRIVATE/started" ] || return 0;sleep .1;done
  return 1
}
wait_stopped() {
  for _ in $(seq 1 100); do
    case "$(systemctl show -p ActiveState --value hadramout-update.service)" in inactive|failed) return 0;; esac
    sleep .1
  done
  return 1
}
if "$REQUEST" bad "$digest"; then exit 1;fi
if runuser -u nobody -- "$REQUEST" "$a" "$digest"; then exit 1;fi
[ ! -e "$PRIVATE/request" ]
"$REQUEST" "$a" "$digest"
wait_started
assert_status running "$a" ""
# Concurrent request must not replace the accepted target.
if "$REQUEST" "$b" "$digest"; then exit 1;fi
[ "$(head -n1 "$PRIVATE/request")" = "$a" ]
# Kill the whole cgroup: even if ExecStopPost is killed, OnFailure runs in a
# separate unit. Never weaken the original whole-cgroup interruption test.
systemctl kill --kill-whom=all --signal=SIGKILL hadramout-update.service
wait_stopped
# OnFailure is asynchronous and may begin after the main unit is failed.
for _ in $(seq 1 150); do
  if grep -q '"errorCode":"interrupted"' "$STATE/status.json" && [ "$(systemctl show -p ActiveState --value hadramout-update-failure-recover.service)" = inactive ]; then break;fi
  sleep .1
done
assert_status error "$a" interrupted
[ "$(systemctl show -p ActiveState --value hadramout-update-failure-recover.service)" = inactive ]
[ ! -e "$PRIVATE/swap.journal" ]
rm -f "$PRIVATE/started"
systemctl reset-failed hadramout-update.service || true
# A second accepted request must work without a reboot after interruption.
"$REQUEST" "$b" "$digest"
wait_started
assert_status running "$b" ""
touch "$PRIVATE/finish"
wait_stopped
assert_status error "$b" interrupted
# An old failure callback must not touch a newly running update or terminal state.
systemctl start hadramout-update-failure-recover.service
assert_status error "$b" interrupted
# Both interrupted operations must have distinct, completed history entries.
python3 - "$STATE/history.json" "$b" "$a" <<'PY'
import json, sys
with open(sys.argv[1]) as stream:
    rows = json.load(stream)
assert [row['targetCommit'] for row in rows] == sys.argv[2:]
assert len({row['operationId'] for row in rows}) == 2
assert all(row['phase'] == 'error' and 'actor' not in row for row in rows)
PY
# Durable journal must block requests even when the update service is inactive.
touch "$PRIVATE/swap.journal"
if "$REQUEST" "$a" "$digest"; then exit 1;fi
[ "$(head -n1 "$PRIVATE/request")" = "$b" ]
rm -f "$PRIVATE/swap.journal"
# Simulate a persisted pre-switch running status after abrupt power loss.
# Real recovery unit clears it before any subsequent service starts.
printf '{"phase":"running","step":"preflight","targetCommit":"%s"}\n' "$b" >"$STATE/status.json"
systemctl start hadramout-update-recover.service
assert_status error "$b" interrupted
echo 'PASS: real systemd asynchronous request, duplicate/invalid/non-root denial, whole-cgroup SIGKILL and independent OnFailure recovery, next request, journal guard and boot recovery unit. No real directory swap or reboot.'
source "$tool/systemd-boot-swap-test.sh"
