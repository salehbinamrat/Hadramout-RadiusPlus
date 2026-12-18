#!/bin/bash
# Disposable Debian VM ONLY. All production supervisor phases execute unchanged.
# Legacy substitutes approval only; independent-full also substitutes verified Git transport.
set -Eeuo pipefail
umask 077
[ "$(id -u)" = 0 ] && [ "$(hostname)" = hadramout-reboot-lab ] && [ -f /opt/hadramout-reboot-fixture/isolated-guest ] || exit 2
[ -f /etc/debian_version ] && [ "$(ps -p 1 -o comm=)" = systemd ] || exit 2
# The SSH operator home may not be traversable by the application account.
cd /
tool=/opt/hadramout-reboot-fixture
state=/var/lib/hadramout-update
private=$state/private
lib=/usr/local/lib/hadramout-update
app=/var/www/salfanet-radius
user=labapp
baseline=6a8104a611262669222a7cf8bb647d1cf0716038
target=44e86965c5b95971086913b28f897bf9bc97226d
expected_tree=29401699b6bbbc1706847c483779b676860a7196
case "${1:-legacy}" in
legacy) ;;
current-host) baseline=c1c75d94aa2f25acd2f2414c9eb381040a3c5414;target=f60bb83f51360eeedb711c43bfbec4a3f885ae9f;expected_tree=59c680bb0d80b0909372ab9cafd7f1c4ec6d0531;;
independent-full|canonical-full) baseline=3cb06bde855b81ae76a30c7da3f6f982a05fa25f;target=5c3ef5eb105c42550c0ebe1ade0d699f3c8413bc
  expected_tree=$(node -e 'const c=require(process.argv[1]);if(c.baseline.commit!==process.argv[2]||c.workerTarget.commit!==process.argv[3])process.exit(1);process.stdout.write(c.workerTarget.tree)' "$tool/chain.json" "$baseline" "$target");;
independent-current|canonical-current) baseline=3cb06bde855b81ae76a30c7da3f6f982a05fa25f
  target=$(node -e 'const c=require(process.argv[1]);if(c.baseline.commit!==process.argv[2])process.exit(1);process.stdout.write(c.panelTarget.commit)' "$tool/chain.json" "$baseline")
  expected_tree=$(node -e 'process.stdout.write(require(process.argv[1]).panelTarget.tree)' "$tool/chain.json");;
*) echo 'Invalid upgrade scenario passed to guest' >&2;exit 2;;
esac
echo "CHECK: guest scenario=${1:-legacy} baseline=$baseline target=$target"
as_app(){ runuser -u "$user" -- env -i HOME=/home/labapp USER=labapp LOGNAME=labapp PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin LANG=C.UTF-8 GIT_TERMINAL_PROMPT=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ALLOW_PROTOCOL=https:file "$@"; }
if [[ "${1:-legacy}" = canonical-* ]]; then
  [ ! -e /usr/bin/git.hadramout-real ] && [ ! -e /opt/hadramout-radius2-lab-transport ]
  [ -z "$(dpkg-divert --list /usr/bin/git)" ]
  package_check=$(dpkg -V git)
  [ -z "$package_check" ]
  if as_app git -C "$app" config --get-regexp '^url\..*\.insteadof$'; then exit 1; else [ "$?" = 1 ]; fi
  echo 'PASS: Debian packaged Git, no diverted binary or URL rewrite.'
fi
source "$lib/http-health.sh"
[ ! -e "$private/swap.journal" ] && grep -q '"errorCode":"recovered"' "$state/status.json"
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$baseline" ]
[ "$(as_app git -C "$app" rev-parse "$target^{tree}")" = "$expected_tree" ]
as_app git -C "$app" merge-base --is-ancestor "$baseline" "$target"
as_app git -C "$app" diff --quiet "$baseline" "$target" -- backend/prisma frontend/prisma deploy/freeradius
# The repository is public. Use its real canonical HTTPS origin, never a mock
# clone, or credential-bearing CI remote. No pushing, no releasing.
as_app git -C "$app" remote set-url origin https://github.com/salehbinamrat/Hadramout-Radius2.git
as_app git -C "$app" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
as_app git -C "$app" merge-base --is-ancestor "$target" refs/remotes/origin/main
# Keep the production diagnostic fail-closed. A slow disposable VM may need
# one brief settling interval after restoring the app; retry only an HTTP-only HOLD.
lab_proxy_diagnostics() {
  local path code rc
  for path in /admin/login /api/health; do
    rc=0
    code=$(curl --noproxy '*' --silent --max-time 3 --output /dev/null \
      --write-out '%{http_code}' "http://127.0.0.1$path" 2>/dev/null) || rc=$?
    [[ "$code" =~ ^[0-9]{3}$ ]] || code=000
    printf 'LAB_PROXY endpoint=%s http=%s curl_exit=%s\n' "$path" "$code" "$rc" >&2
  done
}
lab_host_ready() {
  local report holds
  if report=$(bash "$tool/host-readiness.sh"); then
    printf '%s\n' "$report"
    return 0
  fi
  printf '%s\n' "$report"
  holds=$(sed -n '/^[A-Za-z0-9_]*=HOLD$/{ /^RESULT=HOLD$/!p; }' <<<"$report")
  [[ "$holds" == 'HTTP_PROXY=HOLD' ]] &&
    grep -qx 'RESULT=HOLD' <<<"$report" || return 1
  lab_proxy_diagnostics
  echo 'CHECK: retrying the unchanged host diagnostic once after a 5-second VM settling interval.' >&2
  sleep 5
  if bash "$tool/host-readiness.sh"; then return 0; fi
  lab_proxy_diagnostics
  return 1
}
# Run the actual diagnostic from the root-private transferred source before bootstrap.
echo "CHECK: read-only host readiness for $baseline"
if ! lab_host_ready;then
  echo "Host readiness blocked bootstrap; no update requested." >&2
  bash "$tool/lab-build-diagnostics.sh" report >&2 || true
  exit 1
fi
echo "PASS: actual legacy installation host readiness check before bootstrap."
digest=$(as_app git -C "$app" archive --format=tar "$target" | sha256sum | cut -d' ' -f1)
[[ "$digest" =~ ^[a-f0-9]{64}$ ]]
# Install the exact production supervisor through its real bootstrap, from a
# separate root-owned canonical checkout of the approved target. No app-user
# writable source is executed as root. Approval transport alone is synthetic.
printf '{"repository":"salehbinamrat/Hadramout-Radius2","branch":"main","commit":"%s","tree":"%s","archiveSha256":"%s","schemaPolicy":"unchanged","labAccepted":true}\n' "$target" "$expected_tree" "$digest" >"$private/lab-approval.json"
checkout=$(mktemp -d /root/hadramout-approved-lab-XXXXXX)
git -c http.followRedirects=false clone --no-checkout --single-branch --branch main https://github.com/salehbinamrat/Hadramout-Radius2.git "$checkout"
git -C "$checkout" fsck --full --strict
git -C "$checkout" merge-base --is-ancestor "$target" refs/remotes/origin/main
[ "$(git -C "$checkout" rev-parse "$target^{tree}")" = "$expected_tree" ]
[ "$(git -C "$checkout" archive --format=tar "$target" | sha256sum | cut -d' ' -f1)" = "$digest" ]
git -C "$checkout" -c core.hooksPath=/dev/null checkout --detach "$target"
if as_app test -w "$checkout";then exit 1;fi
bootstrap="$checkout/frontend/vps-install/safe-update/bootstrap.sh"
[ ! -e /etc/sudoers.d/hadramout-update ]
if env NODE_OPTIONS="--require=$tool/lab-bootstrap-approval.cjs" bash "$bootstrap" "$user" "$target" "$(printf '%064d' 0)";then exit 1;fi
[ ! -e /etc/sudoers.d/hadramout-update ]
env NODE_OPTIONS="--require=$tool/lab-bootstrap-approval.cjs" bash "$bootstrap" "$user" "$target" "$digest"
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$baseline" ]
[ ! -e "$private/swap.journal" ]
grep -q '"errorCode":"recovered"' "$state/status.json"
for f in worker.sh db-backup-verify.sh swap-dirs.sh verify-approval.mjs copy-install-config.sh check-install-tree.sh verify-recovery.sh check-origin.sh http-health.sh failure-recover.sh;do
  cmp -s "$lib/$f" "$checkout/frontend/vps-install/safe-update/$f"
  [ "$(stat -c '%u:%a' "$lib/$f")" = 0:755 ]
  if as_app test -w "$lib/$f";then exit 1;fi
done
cmp -s /usr/local/sbin/hadramout-update-request "$checkout/frontend/vps-install/safe-update/request.sh"
[ "$(stat -c '%u:%a' /etc/sudoers.d/hadramout-update)" = 0:440 ]
visudo -cf /etc/sudoers.d/hadramout-update >/dev/null
systemctl cat "pm2-$user.service" | grep -F 'Wants=hadramout-update-verify@labapp.service'
if as_app sudo -n /usr/bin/id >/dev/null 2>&1;then exit 1;fi
if as_app sudo -n /usr/local/sbin/hadramout-update-request invalid invalid;then exit 1;fi
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$baseline" ]
echo 'PASS: actual bootstrap rejected wrong digest, installed exact root-owned supervisor and restricted sudo rule without changing legacy application or starting update.'
# Keep the real release-verification code, and inject fixture transport only
# for the isolated service. The actual bootstrap installed verify-approval.mjs.
mkdir -p /etc/systemd/system/hadramout-update.service.d
printf '[Service]\nEnvironment=NODE_OPTIONS=--require=%s/lab-bootstrap-approval.cjs\n' "$tool" >/etc/systemd/system/hadramout-update.service.d/lab-approval.conf
systemctl daemon-reload
# Enable a bounded diagnostic log only in the fixture: do not modify worker.
# The worker deliberately suppresses stdout; its public status identifies phases.
# Check every expected phase and ensure wrong digest is rejected before staging.
env NODE_OPTIONS="--require=$tool/lab-bootstrap-approval.cjs" node --experimental-strip-types --no-warnings "$lib/verify-approval.mjs" "$target" "$digest" | grep -Fx "$expected_tree"
wrong=$(printf '%064d' 0)
[ "$wrong" != "$digest" ]
if env NODE_OPTIONS="--require=$tool/lab-bootstrap-approval.cjs" node --experimental-strip-types --no-warnings "$lib/verify-approval.mjs" "$target" "$wrong";then exit 1;fi
verify_proxy_health "" http://127.0.0.1
wait_terminal(){
  local last="" current="" phase=""
  for _ in $(seq 1 1800);do
    current=$(cat "$state/status.json")
    phase=$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).phase)' "$current")
    if [ "$current" != "$last" ];then
      node -e 'const v=JSON.parse(process.argv[1]);console.log("worker status:",v.phase,v.step,v.errorCode||"")' "$current"
      last=$current
    fi
    case "$phase" in done|error)
      case "$(systemctl show -p ActiveState --value hadramout-update.service)" in inactive|failed) return 0;;esac;;
    esac
    sleep 3
  done
  return 1
}
checkpoint=worker-request
trap 'echo "Full worker fixture failure at checkpoint $checkpoint line $LINENO" >&2; cat "$state/status.json" >&2 || true; systemctl status hadramout-update.service --no-pager >&2 || true; bash "$tool/lab-build-diagnostics.sh" report >&2 || true' ERR
/usr/local/sbin/hadramout-update-request "$target" "$wrong"
wait_terminal
grep -q '"phase":"error"' "$state/status.json"
grep -q '"errorCode":"verify"' "$state/status.json"
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$baseline" ]
[ ! -e "$private/swap.journal" ]
echo 'PASS: actual worker refuses wrong digest before staging, old runtime unchanged.'
systemctl reset-failed hadramout-update.service || true
# Valid fixture request uses the complete real worker and service.
# Seed both a RADIUS row and shared upload marker; assert no data loss.
mariadb -uroot hadramout_vm -e "INSERT INTO radreply (username,attribute,op,value) VALUES ('ci_vm_card','Reply-Message','=','full-worker-fixture')"
printf 'vm-shared-fixture\n' >/var/data/salfanet/uploads/ci-worker-marker.txt
chown "$user:$user" /var/data/salfanet/uploads/ci-worker-marker.txt
if [ "${1:-legacy}" = current-host ] || [ "${1:-legacy}" = independent-current ] || [ "${1:-legacy}" = canonical-current ];then
  verify_proxy_health "$baseline" http://127.0.0.1
  echo 'PASS: exact current-host bootstrap and wrong-digest refusal; no valid terminal update requested. Continue through admin API only.'
  exit 0
fi
/usr/local/sbin/hadramout-update-request "$target" "$digest"
wait_terminal
checkpoint=terminal-status
echo "CHECK: $checkpoint"
grep -q '"phase":"done"' "$state/status.json"
grep -q '"step":"complete"' "$state/status.json"
grep -q "\"newCommit\":\"$target\"" "$state/status.json"
checkpoint=journal-cleared
echo "CHECK: $checkpoint"
[ ! -e "$private/swap.journal" ]
checkpoint=installed-git-identity
echo "CHECK: $checkpoint"
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$target" ]
# In TCG, a single read-only HTTP sample can time out even after worker health.
# Require two consecutive complete samples, not just a reachable endpoint.
checkpoint=post-switch-http-health
echo "CHECK: $checkpoint"
frontend_health() {
  curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:3000/api/hadramout-health | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{if(JSON.parse(s).commit!==process.argv[1])process.exit(1)}catch{process.exit(1)}})' "$target"
}
healthy=0
for attempt in $(seq 1 20); do
  if verify_proxy_health "$target" http://127.0.0.1 && frontend_health; then
    healthy=$((healthy+1))
    if [ "$healthy" = 2 ]; then break; fi
  else
    healthy=0
    echo "CHECK: HTTP health sample $attempt unsuccessful"
  fi
  sleep 3
done
[ "$healthy" = 2 ]
checkpoint=radius-auth-record
echo "CHECK: $checkpoint"
[ "$(mariadb -uroot -N -B hadramout_vm -e "SELECT COUNT(*) FROM radcheck WHERE username='ci_vm_card' AND value='vm-fixture-only'")" = 1 ]
checkpoint=radius-reply-record
echo "CHECK: $checkpoint"
[ "$(mariadb -uroot -N -B hadramout_vm -e "SELECT COUNT(*) FROM radreply WHERE username='ci_vm_card' AND value='full-worker-fixture'")" = 1 ]
checkpoint=shared-upload-marker
echo "CHECK: $checkpoint"
[ "$(cat /var/data/salfanet/uploads/ci-worker-marker.txt)" = vm-shared-fixture ]
checkpoint=actual-radius-authentication
echo "CHECK: $checkpoint"
result=$(timeout 10 radtest -t pap hadramout_vm vm-radius-only 127.0.0.1 0 testing123 2>&1 || true)
grep -q Access-Accept <<<"$result"
checkpoint=backup-and-previous-counts
echo "CHECK: $checkpoint"
shopt -s nullglob
backups=("$private"/backup-"$baseline"-*)
previous=("/var/www/.hadramout-previous-$baseline-"*)
echo "CHECK: backups=${#backups[@]} previous=${#previous[@]}"
[ "${#backups[@]}" = 1 ] && [ "${#previous[@]}" = 1 ]
checkpoint=backup-integrity
echo "CHECK: $checkpoint"
(cd "${backups[0]}";sha256sum -c database.sha256;sha256sum -c files.sha256;[ -s database-restored-tables ])
checkpoint=previous-git-identity
echo "CHECK: $checkpoint"
[ "$(as_app git -C "${previous[0]}" rev-parse HEAD)" = "$baseline" ]
echo "PASS: real full worker staged verified target ($1), verified backup and restore, switched and health-checked services, retained old release and fixture data."
echo 'Approval transport is synthetic, not a published release; no real panel request yet.'
