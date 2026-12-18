#!/bin/bash
# Run ONLY from the verified, lab-approved source checkout, as root.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
umask 077
[ "$(id -u)" = 0 ] && [ "$#" = 3 ] || { echo 'الاستخدام: sudo bash bootstrap.sh APP_USER COMMIT SHA256' >&2;exit 2; }
[[ "$2" =~ ^[a-f0-9]{40}$ && "$3" =~ ^[a-f0-9]{64}$ ]] || exit 2
user=$1
[[ "$user" =~ ^[a-z_][a-z0-9_-]*$ ]] && [ "$user" != root ] && id "$user" >/dev/null || exit 2
APP=/var/www/salfanet-radius
[ -d "$APP/.git" ] && [ ! -L "$APP" ] && [ "$(stat -c %U "$APP")" = "$user" ] || exit 1
[ "$(stat -c %u /var/www)" = 0 ] && [ "$(node -p 'Number(process.versions.node.split(".")[0])')" -ge 22 ] || exit 1
# Require a real Debian systemd/PM2 installation; do not alter production automatically.
[ "$(ps -p 1 -o comm=)" = systemd ] && systemctl cat "pm2-$user.service" >/dev/null || exit 1
for bin in sudo visudo git node pnpm pm2 mariadb mariadb-dump mariadb-install-db mariadbd mariadb-check curl rsync tar sha256sum freeradius nginx flock redis-cli timeout; do command -v "$bin" >/dev/null || exit 1;done
ROOT=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
LIB=/usr/local/lib/hadramout-update
STATE=/var/lib/hadramout-update
# Verify the bootstrap checkout itself before copying any privileged executable.
commit=$(git -C "$ROOT" rev-parse HEAD)
[ "$commit" = "$2" ] || exit 1
git -C "$ROOT" diff --quiet HEAD --
git -C "$ROOT" diff --cached --quiet
origin=$(git -C "$ROOT" remote get-url --all origin)
[ "$origin" = https://github.com/salehbinamrat/Hadramout-RadiusPlus.git ] || exit 1
git -C "$ROOT" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
git -C "$ROOT" merge-base --is-ancestor "$commit" refs/remotes/origin/main
digest=$(git -C "$ROOT" archive --format=tar "$commit" | sha256sum | cut -d' ' -f1)
[ "$digest" = "$3" ] || exit 1
tree=$(node --experimental-strip-types --no-warnings "$ROOT/frontend/vps-install/safe-update/verify-bootstrap.mjs" "$commit" "$digest")
[ "$tree" = "$(git -C "$ROOT" rev-parse HEAD^{tree})" ]
[ ! -e "$STATE/private/swap.journal" ] || exit 1
if [ -f /tmp/salfanet-update/status.json ] && grep -Eq '"phase"[[:space:]]*:[[:space:]]*"running"' /tmp/salfanet-update/status.json; then echo 'تحقق من توقف التحديث القديم أولًا.' >&2;exit 1;fi
case "$(systemctl show -p ActiveState --value hadramout-update.service 2>/dev/null || true)" in active|activating|deactivating) exit 1;; esac
install -d -m 755 "$LIB" "$STATE" /etc/hadramout-update
install -d -m 700 "$STATE/private"
printf '%s\n' "$user" >/etc/hadramout-update/app-user
chmod 600 /etc/hadramout-update/app-user
for f in journal.mjs verify-deployment.sh worker.sh db-backup-verify.sh swap-dirs.sh verify-approval.mjs copy-install-config.sh check-install-tree.sh verify-recovery.sh check-origin.sh http-health.sh failure-recover.sh; do
  install -m 755 "$ROOT/frontend/vps-install/safe-update/$f" "$LIB/$f"
done
install -m 644 "$ROOT/deploy/check-migration-history.mjs" "$ROOT/deploy/migrations-v24.json" "$LIB/"
install -m 644 "$ROOT/backend/src/server/server-update-policy.ts" "$LIB/server-update-policy.ts"
install -m 755 "$ROOT/frontend/vps-install/safe-update/request.sh" /usr/local/sbin/hadramout-update-request
install -m 644 "$ROOT/frontend/vps-install/safe-update/hadramout-update.service" /etc/systemd/system/hadramout-update.service
install -m 644 "$ROOT/frontend/vps-install/safe-update/hadramout-update-failure-recover.service" /etc/systemd/system/hadramout-update-failure-recover.service
install -m 644 "$ROOT/frontend/vps-install/safe-update/hadramout-update-recover.service" /etc/systemd/system/hadramout-update-recover.service
install -m 644 "$ROOT/frontend/vps-install/safe-update/hadramout-update-verify@.service" /etc/systemd/system/hadramout-update-verify@.service
install -d -m 755 "/etc/systemd/system/pm2-$user.service.d"
printf '[Unit]\nRequires=hadramout-update-recover.service\nAfter=hadramout-update-recover.service\nWants=hadramout-update-verify@%s.service\n' "$user" >"/etc/systemd/system/pm2-$user.service.d/hadramout-update.conf"
rule=$(mktemp)
printf '%s ALL=(root) NOPASSWD: /usr/local/sbin/hadramout-update-request\n' "$user" >"$rule"
visudo -cf "$rule" >/dev/null
install -m 440 "$rule" /etc/sudoers.d/hadramout-update
rm -f "$rule"
systemctl daemon-reload
echo 'تم تجهيز المشرف. لم يبدأ التحديث. استخدم المعرف والبصمة المعتمدين.'
