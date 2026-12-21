#!/bin/bash
# ============================================================================
# SALFANET RADIUS - Installer Debian 12 / 13
# ============================================================================
# لتثبيت Debian 12 أو 13 من المجلد الرئيسي للمشروع.
for arg in "$@"; do
    if [ "$arg" = "--help" ] || [ "$arg" = "-h" ]; then
        echo "bash frontend/vps-install/vps-installer-debian.sh [--env vps|lxc|vm|bare] [--ip IP_ADDRESS]"
        exit 0
    fi
done

export PATH="/usr/local/sbin:/usr/sbin:/sbin:${PATH}"

# تُستخدم المصادقة المحلية أو بيانات الاعتماد التي ينشئها common.sh.

# Dipakai menggantikan SCRIPT_DIR: setiap file langkah menimpa SCRIPT_DIR
BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

source "$BASE_DIR/vps-installer.sh"

detect_os() {
    local ID="" VERSION_ID=""
    [ -f /etc/os-release ] && . /etc/os-release

    if [ "$ID" != "debian" ]; then
        print_error "هذا المثبّت خاص بنظام Debian."
        exit 1
    fi

    case "$VERSION_ID" in
        12|13)
            print_success "Detected: Debian ${VERSION_ID}"
            ;;
        *)
            print_error "Debian ${VERSION_ID:-testing/sid} غير مدعوم. استخدم Debian 12 أو 13."
            exit 1
            ;;
    esac
}

run_step() {
    local LABEL="$1" FILE="$2" FUNC="$3"

    print_info "Running ${LABEL}..."
    source "$BASE_DIR/$FILE"
    "$FUNC" || {
        print_error "${LABEL} failed! Log: ${INSTALL_LOG}"
        exit 1
    }
}

run_installation() {
    print_step "Starting SALFANET RADIUS Installation (Debian)"

    local source_root
    source_root=$(cd "$BASE_DIR/../.." && pwd -P) || exit 1
    [[ $(cat "$source_root/VERSION") =~ ^24[.](0|[1-9][0-9]{0,5})[.](0|[1-9][0-9]{0,5})$ ]] && [ -s "$source_root/pnpm-lock.yaml" ] &&
        [ -s "$source_root/deploy/check-migration-history.mjs" ] && [ -s "$source_root/backend/prisma/schema.prisma" ] || {
            print_error "نسخة التثبيت المحلية غير مكتملة. توقّف قبل إعداد الخادم."
            exit 1
        }
    if [ -n "${RADIUSPLUS_PANEL_SHA:-}" ]; then
        source "$BASE_DIR/install-radiusplus-debian.sh"
        [ "$APP_DIR" = /var/www/salfanet-radius ] && [ -n "$APP_USER" ] && [ "$APP_USER" != root ] &&
            [ "$(radiusplus_source_check "$source_root")" = "$RADIUSPLUS_PANEL_SHA" ] &&
            radiusplus_checkout "$APP_DIR" "$RADIUSPLUS_PANEL_SHA" || {
            print_error "تعذّر تجهيز نسخة RadiusPlus المطابقة في مسار جديد وبحساب تطبيق مستقل."
            exit 1
        }
        export NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$RADIUSPLUS_PANEL_SHA"
    fi
    run_step "Step 1: System Setup"        debian/install-system.sh  install_system
    run_step "Step 2: Node.js"             install-nodejs.sh         install_nodejs
    node "$source_root/scripts/check-source.mjs" || exit 1
    run_step "Step 3: MariaDB"             debian/install-mariadb.sh install_mariadb
    run_step "Step 4: Application Setup"   install-app.sh            install_app

    print_info "Running Step 4b: Redis..."
    source "$BASE_DIR/install-redis.sh"
    install_redis || {
        print_warning "Redis installation failed — application will use in-memory fallback"
        export REDIS_INSTALLED="false"
    }

    run_step "Step 5: FreeRADIUS"          install-freeradius.sh     install_freeradius
    run_step "Step 6: Nginx"               install-nginx.sh          install_nginx
    bash "$BASE_DIR/install-tunnel-helper.sh" "$APP_USER" || exit 1
    run_step "Step 7: PM2 & Build"         install-pm2.sh            install_pm2_and_build

    print_info "Running Step 8: Security Setup..."
    source "$BASE_DIR/debian/install-security.sh"
    install_security_debian || {
        print_warning "اكتمل جزء من إعدادات الحماية. لإكمالها يدويًا شغّل bash frontend/vps-install/debian/install-security.sh"
    }

    print_info "Running Step 9: Auth Self-Heal..."
    if [ -f "$BASE_DIR/fix-auth-after-update.sh" ]; then
        APP_DIR="$APP_DIR" bash "$BASE_DIR/fix-auth-after-update.sh" || {
            print_warning "Auth self-heal warning (continuing...)"
        }
    fi

    export APK_BUILT="false"
    export VPN_CLIENT_INSTALLED="false"

    if [ -n "${RADIUSPLUS_PANEL_SHA:-}" ]; then
        local attempt
        for attempt in {1..12}; do
            if radiusplus_check_runtime "$APP_DIR" "$RADIUSPLUS_PANEL_SHA" "$APP_USER"; then
                print_success "تطابقت بصمة الواجهة والخادم مع RadiusPlus وفرع main عند التثبيت $RADIUSPLUS_PANEL_SHA"
                if [ "${RADIUSPLUS_WITH_UPDATES:-}" = 1 ]; then
                    print_info "سيبدأ تجهيز مشرف التحديث بعد انتهاء تثبيت التطبيق."
                else
                    print_info "تحتاج التحديثات إلى مشرف موثوق ومفتاح الناشر وإصدار معتمد."
                fi
                return 0
            fi
            sleep 3
        done
        print_error "تعذر إثبات سلامة التثبيت. افحص Git وعمليات PM2 وبصمتي الواجهة والخادم واتصال القاعدة."
        return 1
    fi
    print_success "All installation steps completed successfully!"
}

main "$@"
