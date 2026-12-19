#!/bin/bash
# Disposable hosted runner only. No remote reads, release, reboot or production DB.
set -Eeuo pipefail
umask 077
[[ $EUID = 0 && "${GITHUB_ACTIONS:-}" = true && "${RUNNER_ENVIRONMENT:-}" = github-hosted ]]
[[ $(ps -p 1 -o comm=) = systemd && $(pwd -P) = "$(realpath "${GITHUB_WORKSPACE:?}")" ]]
user=salfanet
if id "$user" &>/dev/null; then exit 2; fi
unit=/etc/systemd/system
pm="pm2-$user.service"
verify="hadramout-update-verify@$user.service"
marker=/run/hadramout-update-verified.pem
rule=/etc/sudoers.d/hadramout-update
supervisor=(hadramout-update.service hadramout-update-recover.service hadramout-update-failure-recover.service hadramout-update-verify@.service)
paths=(/etc/hadramout-update /usr/local/lib/hadramout-update /var/lib/hadramout-update
    /usr/local/sbin/hadramout-update-request "$rule" "$unit/$pm" "$unit/$pm.d" "$unit/$verify.d" "$marker" /run/radiusplus-provision.lock)
for name in "${supervisor[@]}"; do paths+=("$unit/$name"); done
for f in "${paths[@]}" /var/www/salfanet-radius /var/empty-radiusplus-ci; do [[ ! -e "$f" && ! -L "$f" ]]; done
tmp=$(mktemp -d /run/radiusplus-ci.XXXXXXXX)
cleanup() {
    systemctl disable --now "$pm" >/dev/null 2>&1 || true
    systemctl stop "$verify" hadramout-update-recover.service >/dev/null 2>&1 || true
    rm -rf -- "${paths[@]}" "$tmp"
    userdel "$user" >/dev/null 2>&1 || true
    systemctl daemon-reload
}
trap cleanup EXIT
trap 'echo "Provisioning lab failed at line $LINENO" >&2' ERR
useradd --system --no-create-home --home-dir /var/empty-radiusplus-ci --shell /usr/sbin/nologin "$user"
mkdir -m 700 /var/empty-radiusplus-ci
paths+=(/var/empty-radiusplus-ci)
root=$tmp/checkout
mkdir "$root"
# A fixture history contains the exact candidate worker, unit files and policy.
cp -a --parents frontend/vps-install/safe-update backend/src/server/server-update-policy.ts \
    deploy/check-migration-history.mjs deploy/migrations-v24.json "$root/"
git -C "$root" init -q -b main
git -C "$root" add .
git -C "$root" -c user.name=Lab -c user.email=fixture@example.invalid commit -qm 'isolated installation'
git -C "$root" remote add origin https://github.com/salehbinamrat/Hadramout-RadiusPlus.git
git -C "$root" update-ref refs/remotes/origin/main HEAD
sha=$(git -C "$root" rev-parse HEAD)
source frontend/vps-install/radiusplus-authorization.sh
source frontend/vps-install/radiusplus-supervisor.sh
authorize() {
    mkdir "$1"
    openssl genpkey -algorithm ED25519 -out "$tmp/test-only.pem"
    openssl pkey -in "$tmp/test-only.pem" -pubout -out "$1/publisher.pem"
    pin=$(rp_public_pin "$1/publisher.pem")
    local expiry=$(( $(date +%s) + 3600 ))
    echo "$expiry" >"$1/expires"
    rp_authorization_message "$root" "$sha" "$pin" "$expiry" >"$tmp/message"
    openssl pkeyutl -sign -inkey "$tmp/test-only.pem" -rawin -in "$tmp/message" -out "$1/install.sig"
    rm -f "$tmp/test-only.pem"
}
authorize "$tmp/first"
first=$pin
authorize "$tmp/other"
other=$pin
cat >"$unit/$pm" <<'UNIT'
[Unit]
Description=Inert PM2 stand-in for isolated boot ordering
[Service]
Type=oneshot
ExecStart=/usr/bin/true
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target
UNIT
chmod 644 "$unit/$pm"
systemctl daemon-reload
# Use a separate shell for expected failures so errexit remains effective.
reject() {
    if bash -euo pipefail -c '
        source frontend/vps-install/radiusplus-authorization.sh
        source frontend/vps-install/radiusplus-supervisor.sh
        rp_apply_supervisor "$@"
    ' bash "$root" "$user" "$1" "$2" "$sha" >"$tmp/rejected" 2>&1; then
        echo 'Unexpected acceptance.' >&2
        exit 1
    fi
}
reject "$tmp/first" "$first"
grep -q 'PM2' "$tmp/rejected" || { tail -5 "$tmp/rejected"; exit 1; }
[[ ! -e "$rule" && ! -e /usr/local/sbin/hadramout-update-request && ! -e /etc/hadramout-update/publisher.pem ]]
systemctl enable "$pm"
rp_apply_supervisor "$root" "$user" "$tmp/first" "$first" "$sha"
[[ ! -e "$marker" ]]
sudo -n -l -U "$user" /usr/local/sbin/hadramout-update-request >/dev/null
systemctl start "$pm"
for i in {1..40};do [[ -f "$marker" ]] && break; sleep .25; done
systemctl is-active --quiet hadramout-update-recover.service
[[ $(systemctl show "$verify" -p Result --value) = success ]]
cmp "$marker" "$tmp/first/publisher.pem"
runuser -u "$user" -- test -r /etc/hadramout-update/publisher.pem
rp_apply_supervisor "$root" "$user" "$tmp/first" "$first" "$sha"
reject "$tmp/other" "$other"
cmp /etc/hadramout-update/publisher.pem "$tmp/first/publisher.pem"
touch /var/lib/hadramout-update/private/swap.journal
reject "$tmp/first" "$first"
grep -q 'الاستعادة' "$tmp/rejected"
[[ -f /var/lib/hadramout-update/private/swap.journal ]]
echo 'PASS signed enrollment, incomplete setup rollback, restricted sudo, real recovery units, boot marker, repeat, pin conflict and pending recovery.'
