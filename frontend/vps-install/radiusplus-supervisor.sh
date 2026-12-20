#!/bin/bash
# Initial provisioning only. Called from the administrator's signed checkout.
# Future releases never install/replace privileged files through this script.
rp_stop() { printf 'HOLD  %s\n' "$*" >&2; exit 1; }

rp_guard_directory() {
    local p=$1
    while [[ "$p" != / ]]; do
        [[ -d "$p" && ! -L "$p" && $(stat -c %u "$p") = 0 ]] &&
            (( (8#$(stat -c %a "$p") & 022) == 0 )) || rp_stop "راجع ملكية وصلاحيات $p"
        p=$(dirname "$p")
    done
}

rp_idle() {
    local state=/var/lib/hadramout-update path unit active
    for path in "$state/private/swap.journal" "$state/private/v24.journal"; do
        [[ ! -e "$path" && ! -L "$path" ]] || rp_stop 'أكمل الاستعادة المعلّقة أولًا.'
    done
    for path in "$state/status.json" /tmp/salfanet-update/status.json; do
        if [[ -f "$path" ]] && grep -Eq '"phase"[[:space:]]*:[[:space:]]*"running"' "$path"; then
            rp_stop 'يوجد تحديث قيد التنفيذ.'
        fi
    done
    for unit in hadramout-update hadramout-update-failure-recover; do
        active=$(systemctl show "$unit.service" -p ActiveState --value)
        [[ "$active" = inactive || "$active" = failed ]] || rp_stop 'المشرف مشغول.'
    done
}

rp_check_units() {
    local user=$1 unit deps
    for unit in hadramout-update.service hadramout-update-recover.service \
        hadramout-update-failure-recover.service "hadramout-update-verify@$user.service"; do
        [[ $(systemctl show "$unit" -p LoadState --value) = loaded ]] || rp_stop "$unit"
    done
    systemctl is-enabled --quiet "pm2-$user.service" || rp_stop 'خدمة PM2 غير مفعّلة للإقلاع.'
    for unit in Requires After Wants; do
        deps=$(systemctl show "pm2-$user.service" -p "$unit" --value)
        if [[ "$unit" = Wants ]]; then
            [[ " $deps " = *" hadramout-update-verify@$user.service "* ]] || rp_stop 'ربط فحص ما بعد الإقلاع غير مكتمل.'
        else
            [[ " $deps " = *' hadramout-update-recover.service '* ]] || rp_stop 'ترتيب الاستعادة قبل PM2 غير مكتمل.'
        fi
    done
}

# Idempotent, create-only writes. The sudo rule is the last file to become live.
# If interrupted, identical files can be resumed. Different contents always stop.
rp_put() {
    local src=$1 dst=$2 mode=$3 dir temp
    dir=$(dirname "$dst")
    rp_guard_directory "$dir"
    if [[ -e "$dst" || -L "$dst" ]]; then
        [[ -f "$dst" && ! -L "$dst" && $(stat -c '%u:%g:%a' "$dst") = "0:0:$mode" ]] &&
            cmp -s -- "$src" "$dst" || rp_stop "ملف مختلف أو غير آمن، لم يُستبدل $dst"
        return 0
    fi
    temp=$(mktemp "$dir/.radiusplus.XXXXXXXX")
    install -o root -g root -m "$mode" -- "$src" "$temp"
    if ! ln -T -- "$temp" "$dst"; then rm -f -- "$temp"; rp_stop "$dst"; fi
    rm -f -- "$temp"
    created+=("$dst")
}

rp_apply_supervisor() (
    set -Eeuo pipefail
    umask 077
    local root=$1 user=$2 bundle=$3 pin=$4 commit=$5 tmp f d
    local lib=/usr/local/lib/hadramout-update cfg=/etc/hadramout-update state=/var/lib/hadramout-update
    local units=/etc/systemd/system request=/usr/local/sbin/hadramout-update-request
    local tool="$root/frontend/vps-install/safe-update"
    local -a created=()
    [[ "$EUID" = 0 && "$user" =~ ^[a-z_][a-z0-9_-]*$ && $(id -u "$user") =~ ^[1-9][0-9]*$ ]]
    rp_guard_directory "$root"
    rp_verify_authorization "$bundle" "$pin" "$root" "$commit"
    tmp=$(mktemp -d /run/radiusplus-setup.XXXXXXXX)
    trap 'rc=$?
        if (( rc != 0 && ${#created[@]} )); then
            for ((i=${#created[@]}-1;i>=0;i--)); do rm -f -- "${created[i]}"; done
            systemctl daemon-reload || true
        fi
        rm -rf -- "$tmp"
        exit "$rc"' EXIT
    trap 'exit 1' HUP INT TERM
    install -m 644 "$bundle/publisher.pem" "$tmp/publisher.pem"
    [[ $(rp_public_pin "$tmp/publisher.pem") = "$pin" ]]
    printf '%s\n' "$user" >"$tmp/user"
    printf '%s ALL=(root) NOPASSWD: %s\n' "$user" "$request" >"$tmp/rule"
    visudo -cf "$tmp/rule" >/dev/null
    printf '[Unit]\nRequires=hadramout-update-recover.service\nAfter=hadramout-update-recover.service\nWants=hadramout-update-verify@%s.service\n' "$user" >"$tmp/pm2"
    # The worker completes any pending rollback and verifies health first. The
    # volatile public-key copy proves this boot ran the post-PM2 verification.
    cat >"$tmp/verified" <<'UNIT'
[Service]
ExecStartPre=/usr/bin/rm -f /run/hadramout-update-verified.pem
ExecStartPre=/usr/bin/systemctl is-active --quiet pm2-%i.service
ExecStartPost=/usr/bin/install -o root -g root -m 0644 /etc/hadramout-update/publisher.pem /run/hadramout-update-verified.pem
UNIT
    exec 7>/run/radiusplus-provision.lock
    flock -n 7 || rp_stop 'التجهيز قيد التنفيذ.'
    for d in "$state" "$cfg" "$lib" "$units/pm2-$user.service.d" "$units/hadramout-update-verify@$user.service.d"; do
        rp_guard_directory "$(dirname "$d")"
        if [[ ! -e "$d" ]]; then mkdir -m 755 "$d"; fi
        rp_guard_directory "$d"
    done
    if [[ ! -e "$state/private" ]]; then mkdir -m 700 "$state/private"; fi
    rp_guard_directory "$state/private"
    [[ $(stat -c %a "$state/private") = 700 ]]
    exec 8>"$state/private/request.lock"
    exec 9>"$state/private/worker.lock"
    flock -n 8
    flock -n 9
    rp_idle
    rp_put "$tmp/publisher.pem" "$cfg/publisher.pem" 644
    rp_put "$tmp/user" "$cfg/app-user" 600
    for f in journal.mjs verify-deployment.sh worker.sh db-backup-verify.sh swap-dirs.sh \
        verify-approval.mjs copy-install-config.sh check-install-tree.sh verify-recovery.sh \
        check-origin.sh http-health.sh failure-recover.sh; do
        rp_put "$tool/$f" "$lib/$f" 755
    done
    for f in check-migration-history.mjs migrations-v24.json; do rp_put "$root/deploy/$f" "$lib/$f" 644; done
    rp_put "$root/backend/src/server/server-update-policy.ts" "$lib/server-update-policy.ts" 644
    rp_put "$tool/request.sh" "$request" 755
    for f in hadramout-update.service hadramout-update-recover.service \
        hadramout-update-failure-recover.service hadramout-update-verify@.service; do
        rp_put "$tool/$f" "$units/$f" 644
    done
    rp_put "$tmp/verified" "$units/hadramout-update-verify@$user.service.d/radiusplus.conf" 644
    rp_put "$tmp/pm2" "$units/pm2-$user.service.d/hadramout-update.conf" 644
    systemctl daemon-reload
    rp_check_units "$user"
    runuser -u "$user" -- test -r "$cfg/publisher.pem"
    runuser -u "$user" -- test -x "$request"
    rp_put "$tmp/rule" /etc/sudoers.d/hadramout-update 440
    visudo -c >/dev/null
    sync -f "$state"
    echo 'SUPERVISOR=INSTALLED'
    echo 'أعد الإقلاع في الوقت المناسب ثم شغّل فحص الجاهزية. لم يبدأ أي تحديث.'
)

rp_installed_host() {
    local root=$1 sha=$2 user=$3 app=/var/www/salfanet-radius bin
    [[ "$EUID" = 0 && "$user" = salfanet && $(ps -p 1 -o comm=) = systemd ]] || rp_stop 'يلزم Debian مع systemd وحساب الخدمة المخصص.'
    rp_guard_directory "$root"
    rp_guard_directory /var/www
    if runuser -u "$user" -- test -w /var/www; then rp_stop 'لا يجوز لحساب الخدمة تعديل المجلد الأب.'; fi
    for bin in sudo visudo git node pnpm pm2 mariadb mariadb-dump mariadb-install-db mariadbd mariadb-check \
        curl rsync tar sha256sum freeradius nginx flock redis-cli timeout runuser; do
        command -v "$bin" >/dev/null || rp_stop "يلزم توفير $bin"
    done
    node --experimental-strip-types --no-warnings -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)'
    [[ $(timeout 3 redis-cli -h 127.0.0.1 ping) = PONG ]] || rp_stop 'تحقق من Redis.'
    radiusplus_check_runtime "$app" "$sha" "$user" || rp_stop 'تعذرت مطابقة النسخة مع الخادم وعمليات PM2.'
    rp_idle
}

rp_postboot() {
    local root=$1 user=salfanet cfg=/etc/hadramout-update marker=/run/hadramout-update-verified.pem
    local sha key
    sha=$(runuser -u "$user" -- git -C /var/www/salfanet-radius rev-parse HEAD)
    rp_installed_host "$root" "$sha" "$user"
    [[ $(cat "$cfg/app-user") = "$user" ]]
    rp_guard_directory "$cfg"
    key=$(rp_public_pin "$cfg/publisher.pem")
    [[ $(stat -c '%u:%a' "$cfg/publisher.pem") = 0:644 ]]
    [[ -f "$marker" && ! -L "$marker" && $(stat -c '%u:%a' "$marker") = 0:644 ]] &&
        cmp -s "$cfg/publisher.pem" "$marker" || rp_stop 'لم تثبت الاستعادة بعد إقلاع PM2.'
    rp_check_units "$user"
    systemctl is-active --quiet hadramout-update-recover.service
    [[ $(systemctl show "hadramout-update-verify@$user.service" -p Result --value) = success ]]
    visudo -cf /etc/sudoers.d/hadramout-update >/dev/null
    sudo -n -l -U "$user" /usr/local/sbin/hadramout-update-request >/dev/null
    (cd / && bash "$root/frontend/vps-install/safe-update/host-readiness.sh")
    printf 'RECOVERY_BOOT=PASS\nPUBLISHER_SHA256=%s\n' "$key"
}
