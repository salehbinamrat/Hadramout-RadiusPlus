#!/bin/bash
# One-time bootstrap for an existing installation. Never run by the web service.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd -P)
source "$root/frontend/vps-install/install-radiusplus-debian.sh"
source "$root/frontend/vps-install/radiusplus-supervisor.sh"
source "$root/frontend/vps-install/radiusplus-authorization.sh"
export GIT_NO_REPLACE_OBJECTS=1
app=/var/www/salfanet-radius
usage() {
    echo 'sudo bash scripts/panel-setup.sh inspect' >&2
    echo 'bash scripts/panel-setup.sh permit BASE_SHA [--first-key]' >&2
    echo 'sudo bash scripts/panel-setup.sh enroll /root/radiusplus-install-permit PUBLIC_SHA256' >&2
    exit 2
}
installed_git() {
    runuser -u salfanet -- env -i PATH=/usr/bin:/bin GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
        GIT_TERMINAL_PROMPT=0 GIT_NO_REPLACE_OBJECTS=1 timeout 10 git -C "$app" -c core.hooksPath=/dev/null "$@" 2>/dev/null
}
case "${1:-}" in
    inspect|enroll)
        if [[ "$1" = inspect ]]; then
            [[ $# == 1 ]] || usage
        else
            [[ $# == 3 && "$2" = /root/* && "$3" =~ ^[a-f0-9]{64}$ ]] || usage
        fi
        [[ $EUID == 0 ]] || rp_stop 'يلزم حساب مسؤول الخادم.'
        rp_guard_directory "$root"
        base=$(installed_git rev-parse --verify HEAD) || rp_stop 'تعذّر قراءة بصمة التثبيت بحساب الخدمة.'
        [[ "$base" =~ ^[0-9a-f]{40}$ && $(installed_git remote get-url --all origin) = "$RADIUSPLUS_ORIGIN" ]] ||
            rp_stop 'تحقّق من مصدر التثبيت وبصمته.'
        printf 'BASE_SHA=%s\n' "$base"
        ;;
    permit)
        [[ ( $# == 2 || ( $# == 3 && "$3" = --first-key ) ) && "$2" =~ ^[a-f0-9]{40}$ ]] || usage
        [[ $EUID != 0 && $(id -un) != salfanet && ! -d "$app" ]] ||
            rp_stop 'استخدم حساب الناشر العادي في بيئة مستقلة عن الخدمة.'
        base=$2
        ;;
    *) usage ;;
esac
cd "$root"
target=$(radiusplus_git rev-parse --verify HEAD)
[[ "$target" =~ ^[0-9a-f]{40}$ && $(radiusplus_git symbolic-ref --short HEAD) = main &&
   $(radiusplus_git remote get-url --all origin) = "$RADIUSPLUS_ORIGIN" &&
   $(radiusplus_git rev-parse refs/remotes/origin/main) = "$target" &&
   $(radiusplus_git rev-parse --is-shallow-repository) = false ]] || rp_stop 'راجع مصدر نسخة المراجعة وفرعها.'
radiusplus_git merge-base --is-ancestor "$base" "$target" || rp_stop 'النسخة المثبتة خارج سجل نسخة المراجعة.'
radiusplus_git diff --quiet HEAD -- || rp_stop 'توجد تغييرات في نسخة المراجعة.'
printf 'REVIEW_SHA=%s\n' "$target"
case "$1" in
    inspect)
        # A failed host check must propagate, even when the remote is reachable.
        exec bash "$root/scripts/first-panel-update.sh" diagnose
        ;;
    permit)
        keys="$HOME/radiusplus-keys"
        if [[ ${3:-} = --first-key ]]; then
            [[ ! -e "$keys" && ! -L "$keys" ]] || rp_stop 'يوجد مسار للمفتاح. لن يُستبدل. استخدم المفتاح الأصلي.'
            bash "$root/scripts/radiusplus-publisher.sh" init "$keys"
        fi
        [[ -d "$keys" && ! -L "$keys" ]] || rp_stop 'استخدم مفتاح الناشر الأصلي، أو اختر --first-key لأول مفتاح فقط.'
        out=$(mktemp -d "$HOME/radiusplus-transfer.XXXXXXXX")
        bash "$root/scripts/first-panel-update.sh" authorize "$base" "$keys" "$out/radiusplus-install-permit"
        printf 'TRANSFER_DIR=%s/radiusplus-install-permit\n' "$out"
        ;;
    enroll)
        rp_guard_directory "$2"
        current=/etc/hadramout-update/publisher.pem
        if [[ -e "$current" || -L "$current" ]]; then
            [[ $(rp_public_pin "$current") = "$3" ]] || rp_stop 'مفتاح الناشر المثبّت مختلف. لن يُستبدل.'
        fi
        exec bash "$root/scripts/first-panel-update.sh" enroll "$base" "$2" "$3"
        ;;
esac
