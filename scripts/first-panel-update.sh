#!/bin/bash
# Bind first supervisor enrollment to the already installed commit, even after
# main advances. Never change the app checkout or substitute a new trust key.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd -P)
source "$root/frontend/vps-install/install-radiusplus-debian.sh"
source "$root/frontend/vps-install/radiusplus-supervisor.sh"
source "$root/frontend/vps-install/radiusplus-authorization.sh"
# Never expose git stderr (proxy information, local paths) in diagnostics.
remote_refs() {
    local refs
    refs=$(runuser -u salfanet -- env -i PATH=/usr/bin:/bin GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
        GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL=https timeout 20 git -C /var/www/salfanet-radius \
        -c core.hooksPath=/dev/null -c http.followRedirects=false ls-remote --exit-code \
        "$RADIUSPLUS_ORIGIN" refs/heads/main refs/tags/server-approved 2>/dev/null) || return 1
    grep -Eq '^[0-9a-f]{40}[[:space:]]refs/heads/main$' <<<"$refs" || return 1
    echo 'REMOTE_MAIN=PASS'
    if grep -Eq '^[0-9a-f]{40}[[:space:]]refs/tags/server-approved$' <<<"$refs"; then
        echo 'SERVER_APPROVED=PRESENT_UNVERIFIED'
    else
        echo 'SERVER_APPROVED=ABSENT'
    fi
}
if [[ $# == 1 && $1 == diagnose ]]; then
    [[ $EUID == 0 ]] || rp_stop 'شغل الفحص بصلاحية المسؤول.'
    rp_guard_directory "$root"
    status=0
    if ! remote_refs; then
        echo 'REMOTE_MAIN=HOLD'
        echo 'SERVER_APPROVED=UNKNOWN'
        echo 'تعذّر الاتصال بحساب الخدمة. راجع DNS والوقت وشهادات HTTPS والوصول إلى GitHub عبر 443.'
        status=1
    fi
    if ! rp_public_pin /etc/hadramout-update/publisher.pem >/dev/null; then
        echo 'PUBLISHER=HOLD'
        status=1
    else
        echo 'PUBLISHER=PUBLIC_KEY_PRESENT'
    fi
    if [[ -x /usr/local/sbin/hadramout-update-request && -f /etc/hadramout-update/app-user ]]; then
        # A separate process preserves errexit inside the postboot inspector.
        bash "$root/frontend/vps-install/install-radiusplus-debian.sh" --check-updates || {
            echo 'POSTBOOT=HOLD'
            status=1
        }
    else
        echo 'SUPERVISOR=HOLD'
        bash "$root/frontend/vps-install/safe-update/host-readiness.sh" || true
        status=1
    fi
    echo 'الفحص محلي للقراءة فقط. تحقّق من البيان الموقّع في اللوحة قبل أي تحديث.'
    exit "$status"
fi
usage() {
    echo 'sudo bash scripts/first-panel-update.sh diagnose' >&2
    echo 'bash scripts/first-panel-update.sh authorize BASE_SHA KEY_DIR NEW_TRANSFER_DIR' >&2
    echo 'sudo bash scripts/first-panel-update.sh enroll BASE_SHA TRANSFER_DIR PUBLIC_SHA256' >&2
    exit 2
}
[[ $# == 4 && "$2" =~ ^[0-9a-f]{40}$ ]] || usage
base=$2
case "$1" in
    authorize)
        [[ $EUID != 0 ]] || rp_stop 'وقّع بحساب الناشر على جهاز موثوق خارج خادم الخدمة.'
        parent=$(mktemp -d)
        ;;
    enroll)
        [[ $EUID == 0 && "$3" = /* && "$4" =~ ^[a-f0-9]{64}$ ]] || usage
        rp_guard_directory "$root"
        [[ $(runuser -u salfanet -- git -C /var/www/salfanet-radius rev-parse HEAD) = "$base" ]] ||
            rp_stop 'البصمة تختلف عن النسخة المثبّتة.'
        # Match the panel's public, noninteractive HTTPS discovery as the service user.
        remote_refs ||
            rp_stop 'تعذر الوصول إلى main بحساب الخدمة. تحقق من DNS والوقت وشهادات HTTPS.'
        parent=$(mktemp -d /root/radiusplus-enroll.XXXXXXXX)
        ;;
    *) usage ;;
esac
trap 'rm -rf -- "$parent"' EXIT
source_dir="$parent/review"
cd "$root"
[[ $(radiusplus_git remote get-url --all origin) = "$RADIUSPLUS_ORIGIN" &&
   $(radiusplus_git symbolic-ref --short HEAD) = main &&
   $(radiusplus_git rev-parse HEAD) = "$(radiusplus_git rev-parse refs/remotes/origin/main)" &&
   $(radiusplus_git rev-parse --is-shallow-repository) = false ]] || rp_stop 'يلزم استنساخ كامل موثوق من main.'
radiusplus_git diff --quiet HEAD -- || rp_stop 'استخدم نسخة نظيفة.'
radiusplus_git merge-base --is-ancestor "$base" HEAD || rp_stop 'بصمة البداية خارج تاريخ main.'
# Only the newly-created staging clone is checked out at the older revision.
GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ALLOW_PROTOCOL=file git -c core.hooksPath=/dev/null clone --local --no-hardlinks --no-checkout --single-branch \
    --branch main --no-tags "$root" "$source_dir"
radiusplus_git -C "$source_dir" remote set-url origin "$RADIUSPLUS_ORIGIN"
radiusplus_git -C "$source_dir" checkout --quiet -B main "$base"
if [[ $1 == authorize ]]; then
    bash "$root/scripts/radiusplus-publisher.sh" authorize-installed "$3" "$4" "$source_dir" "$base"
else
    rp_verify_authorization "$3" "$4" "$source_dir" "$base" || rp_stop 'إذن التثبيت أو البصمة غير صالح.'
    rp_installed_host "$source_dir" "$base" salfanet
    bash "$root/scripts/prepare-print-store.sh"
    rp_apply_supervisor "$source_dir" salfanet "$3" "$4" "$base"
    bash "$root/frontend/vps-install/install-nas-sync.sh" salfanet
    bash "$root/frontend/vps-install/install-tunnel-helper.sh" salfanet
    echo 'تم تجهيز المشرف وأداتي NAS والنفق. أعد الإقلاع في موعد صيانة ثم نفّذ فحص الجاهزية.'
fi
