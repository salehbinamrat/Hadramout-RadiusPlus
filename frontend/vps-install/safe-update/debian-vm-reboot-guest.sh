#!/bin/bash
# Guest-side only; the host never runs this script.
set -Eeuo pipefail
umask 077
[ "$(id -u)" = 0 ] && [ "$(hostname)" = hadramout-reboot-lab ] && [ -f /opt/hadramout-reboot-fixture/isolated-guest ] || exit 2
[ -f /etc/debian_version ] && [ "$(ps -p 1 -o comm=)" = systemd ] || exit 2
tool=/opt/hadramout-reboot-fixture
state=/var/lib/hadramout-update
private=$state/private
lib=/usr/local/lib/hadramout-update
app=/var/www/salfanet-radius
user=labapp
unit=hadramout-lab-consumer.service
git_app(){ runuser -u "$user" -- git -c user.name=Fixture -c user.email=fixture@example.invalid "$@"; }
load(){
  mapfile -t meta <"$private/fixture-meta"
  local_sha=${meta[0]} ; new_sha=${meta[1]} ; stage=${meta[2]} ; previous=${meta[3]}
  [[ "$local_sha" =~ ^[a-f0-9]{40}$ && "$new_sha" =~ ^[a-f0-9]{40}$ ]]
  [[ "$stage" =~ ^/var/www/\.hadramout-stage-[a-f0-9]{40}-[0-9]+$ && "$previous" =~ ^/var/www/\.hadramout-previous-[a-f0-9]{40}-[0-9]+$ ]]
}
case "${1:-}" in
setup)
  for p in "$state" "$lib" /etc/hadramout-update "$app";do [ ! -e "$p" ] && [ ! -L "$p" ] || exit 2;done
  useradd -m -s /bin/bash "$user"
  install -d -m 755 "$state" "$lib" /etc/hadramout-update /var/www
  install -d -m 700 "$private"
  printf '%s\n' "$user" >/etc/hadramout-update/app-user
  for f in worker.sh http-health.sh verify-recovery.sh swap-dirs.sh failure-recover.sh;do install -m 755 "$tool/$f" "$lib/$f";done
  install -m 755 "$tool/request.sh" /usr/local/sbin/hadramout-update-request
  for f in hadramout-update.service hadramout-update-recover.service hadramout-update-verify@.service hadramout-update-failure-recover.service;do
    install -m 644 "$tool/$f" "/etc/systemd/system/$f"
  done
  seed=$(mktemp -d /var/www/.hadramout-vm-seed-XXXXXX)
  chown "$user" "$seed"
  git_app init -q "$seed/old"
  runuser -u "$user" -- bash -c 'printf "old\n" > "$1/release.txt"' bash "$seed/old"
  git_app -C "$seed/old" add release.txt
  git_app -C "$seed/old" commit -qm 'old fixture'
  local_sha=$(git_app -C "$seed/old" rev-parse HEAD)
  git_app clone -q "$seed/old" "$seed/new"
  runuser -u "$user" -- bash -c 'printf "new\n" > "$1/release.txt"' bash "$seed/new"
  git_app -C "$seed/new" commit -qam 'new fixture'
  new_sha=$(git_app -C "$seed/new" rev-parse HEAD)
  stamp=$(date +%s)
  stage="/var/www/.hadramout-stage-$new_sha-$stamp"
  previous="/var/www/.hadramout-previous-$local_sha-$stamp"
  mv -T "$seed/old" "$app";mv -T "$seed/new" "$stage";rmdir "$seed"
  printf '%s\n%s\n%s\n%s\n' "$local_sha" "$new_sha" "$stage" "$previous" >"$private/fixture-meta"
  # A synthetic downstream consumer asserts the old tree is already restored.
  # It uses the same Requires/After relationship as the production PM2 drop-in,
  # but does not impersonate actual PM2 health or clear the journal.
  cat >/etc/systemd/system/$unit <<'UNIT'
[Unit]
Description=Hadramout isolated boot-order assertion
Requires=hadramout-update-recover.service
After=hadramout-update-recover.service

[Service]
Type=oneshot
ExecStart=/bin/bash /opt/hadramout-reboot-fixture/debian-vm-reboot-guest.sh consumer
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable "$unit"
  ;;
first|both)
  load
  systemctl stop "$unit" hadramout-update-recover.service
  [ "$(git_app -C "$app" rev-parse HEAD)" = "$local_sha" ]
  [ "$(git_app -C "$stage" rev-parse HEAD)" = "$new_sha" ]
  [ ! -e "$previous" ]
  printf '%s\n%s\n' "$new_sha" "$(printf '%064d' 3)" >"$private/request"
  printf '%s\n%s\n%s\n' "$local_sha" "$stage" "$previous" >"$private/swap.journal"
  printf '{"phase":"running","step":"switch","targetCommit":"%s"}\n' "$new_sha" >"$state/status.json"
  sync -f "$private"
  if [ "$1" = first ];then mv -T "$app" "$previous"; [ ! -e "$app" ]
  else bash "$lib/swap-dirs.sh" apply "$app" "$stage" "$previous";[ "$(git_app -C "$app" rev-parse HEAD)" = "$new_sha" ];fi
  sync -f /var/www
  cat /proc/sys/kernel/random/boot_id >"$private/armed-boot"
  sync -f "$private"
  ;;
consumer)
  load
  [ "$(git_app -C "$app" rev-parse HEAD)" = "$local_sha" ]
  [ "$(git_app -C "$stage" rev-parse HEAD)" = "$new_sha" ]
  [ "$(cat "$app/release.txt")" = old ] && [ "$(cat "$stage/release.txt")" = new ]
  [ ! -e "$previous" ] && [ -f "$private/swap.journal" ]
  grep -q '"phase":"running"' "$state/status.json"
  grep -q '"step":"rollback"' "$state/status.json"
  cat /proc/sys/kernel/random/boot_id >"$private/consumer-boot"
  ;;
verify)
  load
  # SSH may be ready before multi-user.target; wait for the real consumer unit.
  for _ in $(seq 1 60);do if systemctl is-active --quiet "$unit";then break;fi;sleep 2;done
  systemctl is-active --quiet "$unit"
  systemctl is-active --quiet hadramout-update-recover.service
  [ "$(cat "$private/armed-boot")" != "$(cat /proc/sys/kernel/random/boot_id)" ]
  [ "$(cat "$private/consumer-boot")" = "$(cat /proc/sys/kernel/random/boot_id)" ]
  [ "$(git_app -C "$app" rev-parse HEAD)" = "$local_sha" ]
  [ -f "$private/swap.journal" ]
  if /usr/local/sbin/hadramout-update-request "$(printf '%040d' 9)" "$(printf '%064d' 9)";then exit 1;fi
  echo 'PASS: actual guest boot restored old tree before downstream unit; new request blocked.'
  ;;
reject)
  load
  # Force an incorrect restored identity in a synthetic journal; real verifier
  # must reject it before attempting health checks and must retain the journal.
  printf '%s\n%s\n%s\n' "$new_sha" "$stage" "$previous" >"$private/swap.journal"
  sync -f "$private"
  if systemctl start "hadramout-update-verify@$user.service";then exit 1;fi
  grep -q '"phase":"error"' "$state/status.json"
  grep -q '"errorCode":"rollback"' "$state/status.json"
  [ -f "$private/swap.journal" ]
  echo 'PASS: actual post-boot verifier fails closed on wrong restored SHA.'
  ;;
*) exit 2;;
esac
