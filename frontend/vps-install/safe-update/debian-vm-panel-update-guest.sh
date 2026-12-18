#!/bin/bash
# Subsequent update via the REAL authenticated admin API, on disposable guest.
# Independent-full uses isolated Git and approval transport. No production code or release is changed.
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
baseline=44e86965c5b95971086913b28f897bf9bc97226d
target=2c24ca2490471ad76e6a59f80472c0f14aaafd84
tree=aea2eeafa9b83c00b16394891dee5a1e9ebb1e97
case "${1:-legacy}" in
legacy) ;;
current-host) baseline=c1c75d94aa2f25acd2f2414c9eb381040a3c5414;target=f60bb83f51360eeedb711c43bfbec4a3f885ae9f;tree=59c680bb0d80b0909372ab9cafd7f1c4ec6d0531;;
independent-full|canonical-full) baseline=5c3ef5eb105c42550c0ebe1ade0d699f3c8413bc
  target=$(node -e 'const c=require(process.argv[1]);if(c.workerTarget.commit!==process.argv[2])process.exit(1);process.stdout.write(c.panelTarget.commit)' "$tool/chain.json" "$baseline")
  tree=$(node -e 'process.stdout.write(require(process.argv[1]).panelTarget.tree)' "$tool/chain.json");;
independent-current|canonical-current) baseline=3cb06bde855b81ae76a30c7da3f6f982a05fa25f
  target=$(node -e 'const c=require(process.argv[1]);if(c.baseline.commit!==process.argv[2])process.exit(1);process.stdout.write(c.panelTarget.commit)' "$tool/chain.json" "$baseline")
  tree=$(node -e 'process.stdout.write(require(process.argv[1]).panelTarget.tree)' "$tool/chain.json");;
*) echo 'Invalid upgrade scenario passed to guest' >&2;exit 2;;
esac
echo "CHECK: guest scenario=${1:-legacy} baseline=$baseline target=$target"
as_app(){ runuser -u labapp -- env -i HOME=/home/labapp USER=labapp LOGNAME=labapp PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin LANG=C.UTF-8 GIT_TERMINAL_PROMPT=0 "$@"; }
if [[ "${1:-legacy}" = canonical-* ]]; then
  [ ! -e /usr/bin/git.hadramout-real ] && [ ! -e /opt/hadramout-radius2-lab-transport ]
  [ -z "$(dpkg-divert --list /usr/bin/git)" ]
  package_check=$(dpkg -V git)
  [ -z "$package_check" ]
  if as_app git -C "$app" config --get-regexp '^url\..*\.insteadof$'; then exit 1; else [ "$?" = 1 ]; fi
  echo 'PASS: Debian packaged Git, no diverted binary or URL rewrite.'
fi
source "$lib/http-health.sh"
[ ! -e "$private/swap.journal" ]
if [ "${1:-legacy}" = current-host ] || [ "${1:-legacy}" = independent-current ] || [ "${1:-legacy}" = canonical-current ];then
  grep -q '"errorCode":"verify"' "$state/status.json"
  verify_proxy_health "$baseline" http://127.0.0.1
else
  grep -q '"phase":"done"' "$state/status.json"
fi
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$baseline" ]
as_app git -C "$app" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
as_app git -C "$app" merge-base --is-ancestor "$target" refs/remotes/origin/main
as_app git -C "$app" merge-base --is-ancestor "$baseline" "$target"
[ "$(as_app git -C "$app" rev-parse "$target^{tree}")" = "$tree" ]
as_app git -C "$app" diff --quiet "$baseline" "$target" -- backend/prisma frontend/prisma deploy/freeradius
# The actual root supervisor was installed from baseline by bootstrap; ensure
# the final release has exactly the same privileged supervisor sources.
for f in bootstrap.sh worker.sh request.sh db-backup-verify.sh swap-dirs.sh verify-approval.mjs verify-bootstrap.mjs copy-install-config.sh check-install-tree.sh verify-recovery.sh check-origin.sh http-health.sh failure-recover.sh hadramout-update.service hadramout-update-failure-recover.service hadramout-update-recover.service hadramout-update-verify@.service;do
  as_app git -C "$app" diff --quiet "$baseline" "$target" -- "frontend/vps-install/safe-update/$f"
done
as_app git -C "$app" diff --quiet "$baseline" "$target" -- backend/src/server/server-update-policy.ts
digest=$(as_app git -C "$app" archive --format=tar "$target" | sha256sum | cut -d' ' -f1)
[[ "$digest" =~ ^[a-f0-9]{64}$ ]]
# Root worker and separate real backend see identical fixture approval bytes.
printf '{"repository":"salehbinamrat/Hadramout-Radius2","branch":"main","commit":"%s","tree":"%s","archiveSha256":"%s","schemaPolicy":"unchanged","labAccepted":true}\n' "$target" "$tree" "$digest" >"$private/lab-approval.json"
install -m 644 "$private/lab-approval.json" "$lib/lab-panel-approval.json"
install -m 644 "$tool/lab-panel-approval.cjs" "$lib/lab-panel-approval.cjs"
install -m 644 "$tool/lab-panel-client.mjs" "$lib/lab-panel-client.mjs"
# Same narrowly scoped sudo permission as production bootstrap. No general sudo.
rule=/etc/sudoers.d/hadramout-update
[ "$(stat -c '%u:%a' "$rule")" = 0:440 ]
visudo -cf "$rule" >/dev/null
grep -Fx 'labapp ALL=(root) NOPASSWD: /usr/local/sbin/hadramout-update-request' "$rule"
# Use the real installed bootstrap rule; do not add a lab sudo grant.
# Keep real PM2 services unchanged and network-confined. An extra real Next.js
# backend instance uses the lab-only preload and can fetch public Git history.
# Both the synthetic approval and test API listener are restricted to the VM.
cat >/etc/nginx/conf.d/hadramout-panel-lab.conf <<'NGINX'
server {
 listen 127.0.0.1:18082;
 server_name _;
 location = /api/admin/system/changelog { proxy_pass http://127.0.0.1:3002; }
 location / { return 404; }
}
NGINX
nginx -t
systemctl reload nginx
cleanup(){
  systemctl stop hadramout-panel-lab.service >/dev/null 2>&1 || true
  rm -f /etc/nginx/conf.d/hadramout-panel-lab.conf "$lib/lab-panel-approval.json" "$lib/lab-panel-approval.cjs"
  nginx -t >/dev/null 2>&1 && systemctl reload nginx || true
}
trap cleanup EXIT
trap 'echo "Panel fixture failure at line $LINENO" >&2; cat "$state/status.json" >&2 || true;systemctl status hadramout-panel-lab.service --no-pager >&2 || true; bash "$tool/lab-build-diagnostics.sh" report >&2 || true' ERR
out="$app/backend/.next/standalone/backend"
systemd-run --unit=hadramout-panel-lab --uid=labapp --gid=labapp \
  --property="WorkingDirectory=$out" --setenv=HOME=/home/labapp --setenv=PATH=/usr/local/bin:/usr/bin:/bin \
  --setenv=PORT=3002 --setenv=HOSTNAME=127.0.0.1 --setenv=NODE_ENV=production \
  --setenv=NODE_OPTIONS=--require=/usr/local/lib/hadramout-update/lab-panel-approval.cjs \
  /usr/local/bin/node "$out/server.js"
ready=false
for _ in $(seq 1 60);do
  code=$(curl --noproxy '*' -sS --max-time 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:18082/api/admin/system/changelog || true)
  if [ "$code" = 401 ];then ready=true;break;fi
  sleep 2
done
[ "$ready" = true ]
mariadb -uroot hadramout_vm -e "INSERT INTO radreply (username,attribute,op,value) VALUES ('ci_vm_card','Reply-Message','=','second-panel-fixture')"
# No direct root update command: the actual API must hand off via sudo.
as_app node "$lib/lab-panel-client.mjs" submit "$target" "$digest"
systemctl stop hadramout-panel-lab.service
# Update runs independently after the requesting backend exits.
last=""
for _ in $(seq 1 1800);do
  current=$(cat "$state/status.json")
  if [ "$current" != "$last" ];then
    node -e 'const v=JSON.parse(process.argv[1]);console.log("panel worker status:",v.phase,v.step,v.errorCode||"")' "$current"
    last=$current
  fi
  if grep -q "\"targetCommit\":\"$target\"" "$state/status.json" && grep -Eq '"phase":"(done|error)"' "$state/status.json";then
    case "$(systemctl show -p ActiveState --value hadramout-update.service)" in inactive|failed) break;;esac
  fi
  sleep 3
done
grep -q '"phase":"done"' "$state/status.json"
grep -q "\"newCommit\":\"$target\"" "$state/status.json"
[ ! -e "$private/swap.journal" ]
[ "$(as_app git -C "$app" rev-parse HEAD)" = "$target" ]
healthy=0
for attempt in $(seq 1 20);do
  if verify_proxy_health "$target" http://127.0.0.1;then
    healthy=$((healthy+1));[ "$healthy" = 2 ] && break
  else healthy=0;fi
  sleep 3
done
[ "$healthy" = 2 ]
as_app node "$lib/lab-panel-client.mjs" verify "$target" "$digest"
[ "$(mariadb -uroot -N -B hadramout_vm -e "SELECT COUNT(*) FROM radreply WHERE username='ci_vm_card' AND value='second-panel-fixture'")" = 1 ]
[ "$(cat /var/data/salfanet/uploads/ci-worker-marker.txt)" = vm-shared-fixture ]
if [ "${1:-legacy}" = current-host ] || [ "${1:-legacy}" = independent-full ] || [ "${1:-legacy}" = canonical-full ] || [ "${1:-legacy}" = independent-current ] || [ "${1:-legacy}" = canonical-current ];then
  shopt -s nullglob
  backups=("$private"/backup-"$baseline"-*)
  previous=("/var/www/.hadramout-previous-$baseline-"*)
  [ "${#backups[@]}" = 1 ] && [ "${#previous[@]}" = 1 ]
  (cd "${backups[0]}";sha256sum -c database.sha256;sha256sum -c files.sha256;[ -s database-restored-tables ])
  [ "$(as_app git -C "${previous[0]}" rev-parse HEAD)" = "$baseline" ]
  [ "$(mariadb -uroot -N -B hadramout_vm -e "SELECT COUNT(*) FROM radcheck WHERE username='ci_vm_card' AND value='vm-fixture-only'")" = 1 ]
  result=$(timeout 10 radtest -t pap hadramout_vm vm-radius-only 127.0.0.1 0 testing123 2>&1 || true)
  grep -Eq '^[[:space:]]*Received Access-Accept Id [0-9]+' <<<"$result"
  echo 'PASS: current-host panel-only upgrade preserved prior tree, verified backup and restore and real RADIUS authentication.'
fi
echo 'PASS: subsequent update triggered by real authenticated admin API, not terminal request; worker completed and normal backend reported success.'
echo 'Lab-only approval transport and separate requesting backend; no browser UI click or published production approval.'

# Host verifies this identity again after the independent business-data check.
# This file intentionally is NOT a production approval manifest.
node_version=$(as_app node --version)
if [ "${1:-legacy}" = current-host ] || [ "${1:-legacy}" = independent-current ] || [ "${1:-legacy}" = canonical-current ];then [ "$node_version" = v22.24.0 ];fi
git_transport=canonical-main
case "${1:-legacy}" in independent-full|independent-current) git_transport=local-bundle-fixture;; esac
printf '{"format":"hadramout-vm-evidence-v1","baselineCommit":"%s","testedCommit":"%s","tree":"%s","archiveSha256":"%s","nodeVersion":"%s","productionApproved":false,"approvalTransport":"fixture","gitTransport":"%s"}\n' "$baseline" "$target" "$tree" "$digest" "$node_version" "$git_transport" >"$private/release-candidate-evidence.json"
