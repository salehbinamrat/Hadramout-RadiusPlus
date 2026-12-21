#!/bin/bash
# Emulate a power loss immediately after the directory swap. Only the
# unusable target and request are synthetic. Recovery uses the unmodified
# supervisor, systemd ordering, Git, PM2 and application health checks.
set -Eeuo pipefail
umask 077
trap 'echo "FAIL rollback $LINENO" >&2' ERR
app=/var/www/salfanet-radius
lab=/var/lib/phase5a
[[ $EUID == 0 && $(hostname) == radiusplus-5a && $(ps -p 1 -o comm=) == systemd &&
   $(cat /sys/class/dmi/id/product_serial) == RADIUSPLUS-5A && $PWD == "$app" &&
   $(ls /sys/class/net) == lo && -f /run/phase5a-lab && -d $lab/evidence &&
   ${2:-} =~ ^[a-f0-9]{40}$ && $(cat tools/revision) == "$2" ]] || exit 2
commit=$2
root=/var/lib/hadramout-update
private=$root/private
lib=/usr/local/lib/hadramout-update
units=/etc/systemd/system
src=frontend/vps-install/safe-update
target=$(printf 'unbootable-5a-%s' "$commit" | sha1sum | cut -d' ' -f1)
stage=/var/www/.hadramout-stage-$target-1
previous=/var/www/.hadramout-previous-$commit-1
boot=$(cat /proc/sys/kernel/random/boot_id)
balance() { mariadb -NB -uroot phase5_live -e "SELECT ROUND(balance) FROM pppoe_users WHERE id='p5-user'"; }
head_matches() { [[ $(runuser -u salfanet -- git -C "$app" rev-parse HEAD) == "$commit" ]]; }

case ${1:-} in
  interrupt)
    [[ $(cat "$lab/first") == "$boot" && ! -e $root && ! -e $lib && ! -e $app/.git &&
       ! -e $stage && ! -e $previous && ! -e /etc/hadramout-update && $(balance) == 5200 ]]
    systemctl enable --now redis-server
    systemctl stop pm2-salfanet.service
    # Do not install an approval key, sudo rule or update service.
    install -d -m755 "$lib" "$root" /etc/hadramout-update "$units/pm2-salfanet.service.d"
    install -d -m700 "$private"
    printf 'salfanet\n' >/etc/hadramout-update/app-user
    for file in journal.mjs worker.sh verify-deployment.sh swap-dirs.sh verify-recovery.sh http-health.sh; do
      install -m755 "$src/$file" "$lib/"
    done
    install -m644 backend/src/server/server-update-policy.ts "$lib/"
    install -m644 "$src"/hadramout-update-{recover,verify@}.service "$units/"
    # Mirror the PM2 dependency in bootstrap.sh. Require proof that the
    # journal is still pending and the old directory is back before PM2.
    cat >"$units/pm2-salfanet.service.d/hadramout-update.conf" <<UNIT
[Unit]
Requires=hadramout-update-recover.service
After=hadramout-update-recover.service
Wants=hadramout-update-verify@salfanet.service
[Service]
ExecStartPre=+/usr/bin/test -s $private/swap.journal
ExecStartPre=/usr/bin/test -s $app/tools/revision
UNIT
    mv tools/revision.git .git
    chown -R salfanet:salfanet .git
    head_matches
    sha256sum .env ecosystem.config.js >"$lab/installation.sha256"
    op=$(tr -d '-' </proc/sys/kernel/random/uuid)
    digest=$(printf '%s' "$target" | sha256sum | cut -d' ' -f1)
    node --no-warnings "$lib/journal.mjs" accept "$op" "$digest" "$target" "$digest"
    printf '%s\n' "$target" "$digest" "$op" >"$private/request"
    printf '{"phase":"running","step":"switch","targetCommit":"%s","operationId":"%s"}\n' "$target" "$op" >"$root/status.json"
    printf '%s\n' "$commit" "$stage" "$previous" >"$private/swap.journal"
    mkdir "$stage"
    printf '%s\n' "$op" >"$stage/interrupted"
    sync -f "$private"
    cd /
    bash "$lib/swap-dirs.sh" apply "$app" "$stage" "$previous"
    sync -f /var/www
    [[ $(cat "$app/interrupted") == "$op" && ! -e $app/tools && -s $previous/tools/revision && ! -e $stage ]]
    ;;
  verify)
    [[ $(cat "$lab/first") != "$boot" && ! -e $previous && -s $stage/interrupted ]]
    systemctl is-active --quiet hadramout-update-recover.service
    # The verifier waits for all live services, then persists the journal.
    for attempt in {1..180}; do
      if [[ ! -e $private/swap.journal ]]; then break; fi
      if systemctl is-failed --quiet hadramout-update-verify@salfanet.service; then exit 1; fi
      sleep 2
    done
    [[ ! -e $private/swap.journal && $(balance) == 5200 ]]
    head_matches
    sha256sum --status -c "$lab/installation.sha256"
    node --input-type=module - "$target" "$commit" "$stage" >"$lab/evidence/rollback.json" <<'NODE'
import {readFileSync} from 'node:fs';
const [target, commit, stage] = process.argv.slice(2);
const root = '/var/lib/hadramout-update/';
const read = path => JSON.parse(readFileSync(root + path, 'utf8'));
const op = readFileSync(stage+'/interrupted','utf8').trim();
if (!/^[0-9a-f]{32}$/.test(op)) process.exit(1);
const status = read('status.json'), history = read('history.json'), entry = read('private/op-'+op+'.json');
if (history.length !== 1 || entry.op !== op || entry.result?.recovered !== true ||
    status.errorCode !== 'recovered' || history[0].errorCode !== 'recovered') process.exit(1);
for (const row of [status,history[0],entry.result]) {
  if (row.operationId !== op || row.targetCommit !== target || row.localCommit !== commit ||
      row.phase !== 'error' || row.step !== 'rollback' || row.newCommit) process.exit(1);
}
console.log(JSON.stringify({ok:true,restoredCommit:commit,prePm2:true,healthVerified:true,
  journalClosed:true,singleHistoryEntry:true,balancePreserved:true,configurationPreserved:true}));
NODE
    ;;
  *) exit 2 ;;
esac
