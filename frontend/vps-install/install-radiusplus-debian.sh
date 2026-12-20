#!/bin/bash
# Fresh install, optional signed supervisor enrollment, or read-only post-boot diagnostics.
RADIUSPLUS_ORIGIN=https://github.com/salehbinamrat/Hadramout-RadiusPlus.git

radiusplus_git() (
    export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL=https
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
    git -c http.followRedirects=false -c core.hooksPath=/dev/null -c fetch.fsckObjects=true "$@"
)

radiusplus_source_check() {
    local root=$1 head remote status
    [ -d "$root/.git" ] && [ ! -L "$root/.git" ] &&
        [ "$(radiusplus_git -C "$root" rev-parse --show-toplevel)" = "$root" ] &&
        [ "$(radiusplus_git -C "$root" rev-parse --is-shallow-repository)" = false ] &&
        [ "$(radiusplus_git -C "$root" symbolic-ref --short HEAD)" = main ] &&
        [ "$(radiusplus_git -C "$root" remote get-url --all origin)" = "$RADIUSPLUS_ORIGIN" ] || {
        echo 'يلزم استنساخ فرع main كاملًا من مستودع RadiusPlus الرسمي عبر HTTPS.' >&2
        return 1
    }
    status=$(radiusplus_git -C "$root" --no-optional-locks status --porcelain --untracked-files=all --ignored=matching) || return 1
    [ -z "$status" ] || { echo 'استخدم مجلد استنساخ جديدًا دون تعديلات أو ملفات إضافية.' >&2; return 1; }
    head=$(radiusplus_git -C "$root" rev-parse --verify HEAD) || return 1
    remote=$(radiusplus_git ls-remote --exit-code "$RADIUSPLUS_ORIGIN" refs/heads/main) || {
        echo 'تعذّر التحقق من main على GitHub.' >&2; return 1;
    }
    [[ "$head" =~ ^[0-9a-f]{40}$ ]] && [ "$remote" = "$head"$'\t'refs/heads/main ] || {
        echo 'تغيّرت بصمة main. استنسخ أحدث نسخة وافحصها من جديد.' >&2
        return 1
    }
    printf '%s\n' "$head"
}

radiusplus_checkout() {
    local target=$1 expected=$2
    [[ "$expected" =~ ^[0-9a-f]{40}$ ]] && [ ! -e "$target" ] && [ ! -L "$target" ] || return 1
    radiusplus_git clone --no-checkout --single-branch --branch main --no-tags "$RADIUSPLUS_ORIGIN" "$target" || return 1
    [ "$(radiusplus_git -C "$target" rev-parse HEAD)" = "$expected" ] || {
        echo 'تغيرت نسخة المصدر أثناء التثبيت. توقف التجهيز قبل إعداد الخدمات.' >&2
        return 1
    }
    radiusplus_git -C "$target" checkout --quiet main || return 1
    [ "$(radiusplus_git -C "$target" remote get-url --all origin)" = "$RADIUSPLUS_ORIGIN" ] &&
        radiusplus_git -C "$target" diff --quiet HEAD --
}

radiusplus_check_runtime() {
    local app=$1 expected=$2 user=$3 endpoint
    [ "$user" != root ] && [ -n "$user" ] && [ "$(stat -c %U "$app")" = "$user" ] || return 1
    sudo -u "$user" bash "$app/frontend/vps-install/safe-update/check-origin.sh" "$app" || return 1
    [ "$(sudo -u "$user" git -C "$app" rev-parse HEAD)" = "$expected" ] || return 1
    sudo -u "$user" git -C "$app" diff --quiet HEAD -- || return 1
    sudo -u "$user" git -C "$app" ls-files --others --exclude-standard -z |
      node -e 'const names=require("node:fs").readFileSync(0,"utf8").split("\0");
        if(names.some(p=>p && !["ecosystem.config.js","INSTALLATION_INFO.txt"].includes(p))) process.exit(1)' || return 1
    systemctl cat "pm2-$user.service" >/dev/null || return 1
    sudo -Hu "$user" pm2 jlist | node -e '
      const apps=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
      for (const name of ["salfanet-frontend","salfanet-backend","salfanet-cron","salfanet-wa"]) {
        const rows=apps.filter(a=>a.name===name);
        if(rows.length!==1 || rows[0].pm2_env.status!=="online") process.exit(1);
      }' || return 1
    for endpoint in 3000/api/hadramout-health 3001/api/health; do
        curl --noproxy '*' --silent --fail --max-time 5 "http://127.0.0.1:$endpoint" |
          node -e 'const v=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
            if(v.commit!==process.argv[1] || (process.argv[2].startsWith("3001/") &&
              (v.dbReady!==true || v.status!=="ok"))) process.exit(1)' "$expected" "$endpoint" || return 1
    done
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    set -euo pipefail
    root=$(cd "$(dirname "$0")/../.." && pwd -P)
    cd "$root"
    source "$root/frontend/vps-install/radiusplus-authorization.sh"
    source "$root/frontend/vps-install/radiusplus-supervisor.sh"
    usage() {
        echo 'bash frontend/vps-install/install-radiusplus-debian.sh --check [--updates DIR PIN] | --env vm|bare|vps|lxc [--updates DIR PIN] | --configure-updates DIR PIN | --check-updates' >&2
        exit 2
    }
    mode=${1:-}
    case "$mode" in
        --check) shift ;;
        --env) [[ "${2:-}" =~ ^(vm|bare|vps|lxc)$ ]] || usage; kind=$2; shift 2 ;;
        --configure-updates) [[ $# = 3 ]] || usage; shift ;;
        --check-updates)
            [[ $# = 1 && "$EUID" = 0 ]] || usage
            rp_postboot "$root"
            exit 0 ;;
        *) usage ;;
    esac
    bundle=
    if [[ $# -gt 0 ]]; then
        if [[ "$mode" != --configure-updates ]]; then
            [[ $# = 3 && "$1" = --updates ]] || usage
            shift
        fi
        [[ $# = 2 && "$1" = /* && "$2" =~ ^[a-f0-9]{64}$ ]] || usage
        bundle=$1
        pin=$2
        if [[ "$mode" != --check ]]; then
            [[ "$EUID" = 0 && $(ps -p 1 -o comm=) = systemd ]] || rp_stop 'يلزم تشغيل المثبّت بصلاحيات المسؤول على systemd.'
            rp_guard_directory "$root"
        fi
    fi
    if [[ "$mode" = --configure-updates ]]; then
        # A retry can use the same signed checkout after main advances.
        RADIUSPLUS_PANEL_SHA=$(radiusplus_git rev-parse HEAD)
    else
        RADIUSPLUS_PANEL_SHA=$(radiusplus_source_check "$root")
    fi
    echo "RadiusPlus  $RADIUSPLUS_PANEL_SHA"
    if [[ -n "$bundle" ]]; then
        trap 'echo "HOLD  تحقق من إذن التثبيت وبصمة المفتاح وصلاحية النسخة." >&2' ERR
        rp_verify_authorization "$bundle" "$pin" "$root" "$RADIUSPLUS_PANEL_SHA"
        trap - ERR
        echo 'INSTALL_AUTHORIZATION=PASS'
    fi
    if [[ "$mode" = --check ]]; then exit 0; fi
    export APP_DIR=/var/www/salfanet-radius RADIUSPLUS_PANEL_SHA
    if [[ "$mode" = --env ]]; then
        [[ ! -L /var/data && ! -e /var/data/salfanet && ! -L /var/data/salfanet ]] ||
            rp_stop 'يوجد مسار بيانات سابق أو رابط. احفظ بياناتك واستخدم جهازًا نظيفًا.'
        if id -u salfanet >/dev/null 2>&1; then rp_stop 'حساب الخدمة salfanet موجود مسبقًا. راجع التثبيت قبل المتابعة.'; fi
        [[ ! -e "$APP_DIR" && ! -L "$APP_DIR" ]] || rp_stop 'مسار التطبيق موجود بالفعل. استخدم مسار تجهيز التحديثات دون إعادة التنصيب.'
        if [[ -n "$bundle" ]]; then
            [[ ! -e /etc/hadramout-update && ! -e /var/lib/hadramout-update && ! -e /usr/local/lib/hadramout-update ]] ||
                rp_stop 'توجد ملفات مشرف سابق. راجع التثبيت قبل المتابعة.'
            export RADIUSPLUS_WITH_UPDATES=1
        fi
        bash "$root/frontend/vps-install/vps-installer-debian.sh" --env "$kind"
    fi
    if [[ -n "$bundle" ]]; then
        trap 'echo "HOLD  لم يكتمل تجهيز المشرف. راجع السبب وأعد --configure-updates دون إعادة تنصيب التطبيق." >&2' ERR
        rp_installed_host "$root" "$RADIUSPLUS_PANEL_SHA" salfanet
        rp_apply_supervisor "$root" salfanet "$bundle" "$pin" "$RADIUSPLUS_PANEL_SHA"
        trap - ERR
    fi
fi
