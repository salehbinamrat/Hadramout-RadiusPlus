#!/bin/bash
# ============================================================================
# SALFANET RADIUS - Main Installer
# ============================================================================
# Satu installer untuk semua environment:
#   - Public VPS (DigitalOcean, Vultr, Hetzner, Linode, dll)
#   - Proxmox LXC Container (local / intranet)
#   - Proxmox VM / KVM Local
#   - Bare Metal / Server Fisik Lokal
#
# Usage:
#   bash vps-installer.sh              # Interactive (recommended)
#   bash vps-installer.sh --env lxc    # Force LXC mode
#   bash vps-installer.sh --env vm     # Force VM mode
#   bash vps-installer.sh --env vps    # Force VPS mode
#   bash vps-installer.sh --env bare   # Force bare metal mode
# ============================================================================

set -e
set -o pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Parse CLI args
while [[ "$#" -gt 0 ]]; do
    case $1 in
        --env) export DEPLOY_ENV="$2"; shift ;;
        --ip)  export FORCE_IP="$2";   shift ;;
        --help|-h)
            echo "Usage: bash vps-installer.sh [--env vps|lxc|vm|bare] [--ip IP_ADDRESS]"
            exit 0
            ;;
    esac
    shift
done

source "$SCRIPT_DIR/common.sh"

# ============================================================================
# STEP 0: PILIH ENVIRONMENT
# ============================================================================

select_environment() {
    print_step "الخطوة التمهيدية، اختيار البيئة"

    # Deteksi otomatis dulu
    detect_environment

    echo -e "${CYAN}البيئة المكتشفة ${WHITE}${DEPLOY_ENV_LABEL}${NC}"
    echo ""
    echo "اختر بيئة التشغيل المناسبة"
    echo ""
    echo -e "  ${WHITE}1)${NC} Public VPS / Cloud Server"
    echo -e "     ${YELLOW}DigitalOcean, Vultr, Hetzner, Google Cloud, AWS وغيرها${NC}"
    echo -e "عنوان عام يتطلب قواعد UFW مقيّدة للمصادر المصرّح بها"
    echo ""
    echo -e "  ${WHITE}2)${NC} Proxmox LXC Container"
    echo -e "     ${YELLOW}حاوية محلية على Proxmox بعنوان خاص أو شبكة VLAN${NC}"
    echo -e "تم تجاوز UFW مع الوصول من الشبكة المحلية"
    echo ""
    echo -e "  ${WHITE}3)${NC} Proxmox VM / KVM / VirtualBox"
    echo -e "     ${YELLOW}آلة افتراضية محلية بعنوان خاص${NC}"
    echo -e "جدار UFW نشط مع الوصول من الشبكة المحلية"
    echo ""
    echo -e "${WHITE}4)${NC} خادم محلي فعلي"
    echo -e "${YELLOW}خادم فعلي في المكتب أو المنزل بعنوان خاص${NC}"
    echo -e "جدار UFW نشط مع الوصول من الشبكة المحلية"
    echo ""

    # Tentukan default berdasarkan deteksi
    local DEFAULT_CHOICE="1"
    case "$DEPLOY_ENV" in
        lxc)  DEFAULT_CHOICE="2" ;;
        vm)   DEFAULT_CHOICE="3" ;;
        bare) DEFAULT_CHOICE="4" ;;
        vps)  DEFAULT_CHOICE="1" ;;
    esac

    read -t 20 -p "اختر [1/2/3/4] والافتراضي ${DEFAULT_CHOICE} لبيئة ${DEPLOY_ENV_LABEL} " ENV_CHOICE </dev/tty \
        || ENV_CHOICE="$DEFAULT_CHOICE"
    echo ""

    case "${ENV_CHOICE:-$DEFAULT_CHOICE}" in
        1) export DEPLOY_ENV="vps"  ;;
        2) export DEPLOY_ENV="lxc"  ;;
        3) export DEPLOY_ENV="vm"   ;;
        4) export DEPLOY_ENV="bare" ;;
        *) export DEPLOY_ENV="$DEPLOY_ENV" ;;
    esac

    apply_environment_settings
    print_success "Environment: ${DEPLOY_ENV_LABEL}"

    if [ "$IS_CONTAINER" = "true" ]; then
        echo ""
        print_info "اكتُشفت حاوية LXC"
        print_info "تم تجاوز UFW ويُضبط الجدار الناري على مضيف Proxmox"
        print_info "  - أضف القواعد إلى جدار الحماية الخاص بمركز البيانات في Proxmox"
        print_info "قيّد الإدارة ومنافذ الويب بمصدر الإدارة، و1812 و1813 بمصادر NAS المصرح بها."
    fi
    echo ""
}

# ============================================================================
# INITIALIZATION
# ============================================================================

initialize_installer() {
    print_banner
    initialize_user_selection

    # Deteksi IP
    local DETECTED_IP=""
    local IP_TYPE=""

    # Gunakan FORCE_IP jika disediakan via --ip
    if [ -n "${FORCE_IP:-}" ]; then
        DETECTED_IP="$FORCE_IP"
        IP_TYPE="Manual/Forced"
    else
        DETECTED_IP=$(detect_ip_address)
        # Tentukan tipe IP
        if [[ "$DETECTED_IP" =~ ^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|127\.) ]]; then
            case "$DEPLOY_ENV" in
                lxc)  IP_TYPE="Private - Proxmox LXC" ;;
                vm)   IP_TYPE="Private - Local VM" ;;
                bare) IP_TYPE="Private - Local Server" ;;
                *)    IP_TYPE="Private/Local" ;;
            esac
        else
            IP_TYPE="Public"
        fi
    fi

    show_installation_info "$DETECTED_IP" "$IP_TYPE"

    # Konfirmasi / override IP
    echo -e "عنوان الخادم المحدد ${CYAN}${DETECTED_IP}${NC} (${IP_TYPE})"
    echo ""
    read -t 15 -p "هل تريد استخدام هذا العنوان؟ [Y/n/custom] " IP_CONFIRM </dev/tty || IP_CONFIRM="y"
    echo ""

    if [[ "$IP_CONFIRM" =~ ^[Nn]$ ]]; then
        read -p "أدخل عنوان IP " MANUAL_IP </dev/tty
        if [[ $MANUAL_IP =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
            export VPS_IP="$MANUAL_IP"
            print_success "سيُستخدم العنوان المُدخل يدويًا $VPS_IP"
        else
            print_error "الصيغة غير صالحة. سيُستخدم العنوان المكتشف $DETECTED_IP"
            export VPS_IP="$DETECTED_IP"
        fi
    elif [[ "$IP_CONFIRM" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        export VPS_IP="$IP_CONFIRM"
        print_success "سيُستخدم العنوان المخصّص $VPS_IP"
    else
        export VPS_IP="$DETECTED_IP"
        print_success "سيُستخدم العنوان $VPS_IP"
    fi

    # Untuk LXC / VM: info tambahan akses
    if [[ "$DEPLOY_ENV" =~ ^(lxc|vm|bare)$ ]]; then
        echo ""
        print_info "يتاح التطبيق عبر الشبكة المحلية"
        print_info "  URL: http://${VPS_IP}"
        print_info "تأكد من اتصال الأجهزة بالشبكة نفسها"
        if [ "$DEPLOY_ENV" = "lxc" ]; then
            print_info "أو راجع توجيه المنافذ على مضيف Proxmox"
        fi
    fi

    echo ""

    # ---- Domain & SSL (hanya untuk VPS publik) ----
    export VPS_DOMAIN=""
    export VPS_USE_SSL="false"
    if [ "${DEPLOY_ENV}" = "vps" ]; then
        echo -e "${CYAN}[Domain & SSL]${NC}"
        echo -e "أدخل اسم النطاق إن توفر، مثل radius.example.org"
        echo -e "يضبط المثبّت شهادة SSL عبر Let's Encrypt باستخدام Certbot"
        echo -e "${YELLOW}تأكد من توجيه DNS إلى ${VPS_IP} قبل المتابعة.${NC}"
        echo -e "اترك الحقل فارغًا للوصول بالعنوان فقط"
        echo ""
        read -t 30 -p "أدخل النطاق أو اتركه فارغًا للتخطي " DOMAIN_INPUT </dev/tty || DOMAIN_INPUT=""
        echo ""
        if [ -n "$DOMAIN_INPUT" ]; then
            # Validasi format domain sederhana
            if [[ "$DOMAIN_INPUT" =~ ^[a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z]{2,})+$ ]]; then
                export VPS_DOMAIN="$DOMAIN_INPUT"
                echo ""
                read -t 15 -p "البريد الإلكتروني لشهادة Let's Encrypt " SSL_EMAIL </dev/tty || SSL_EMAIL=""
                export VPS_SSL_EMAIL="${SSL_EMAIL:-admin@${VPS_DOMAIN}}"
                export VPS_USE_SSL="true"
                print_success "Domain: ${VPS_DOMAIN}"
                print_info "SSL email: ${VPS_SSL_EMAIL}"
            else
                print_warning "صيغة النطاق غير صالحة. تم تجاوزه"
            fi
        else
            print_info "تم تجاوز النطاق. يتاح الوصول بالعنوان ${VPS_IP}"
        fi
    fi

    export INSTALL_INFO_FILE="${APP_DIR}/INSTALLATION_INFO.txt"
    export NEXTAUTH_SECRET=$(generate_secret)
    print_info "اكتملت التهيئة"
}

# ============================================================================
# KONFIRMASI SEBELUM MULAI
# ============================================================================

confirm_installation() {
    echo ""
    echo -e "${WHITE}=====================================================${NC}"
    echo -e "${WHITE}ملخص التثبيت${NC}"
    echo -e "${WHITE}=====================================================${NC}"
    echo -e "  Environment : ${GREEN}${DEPLOY_ENV_LABEL}${NC}"
    echo -e "  IP Address  : ${GREEN}${VPS_IP}${NC}"
    if [ -n "${VPS_DOMAIN:-}" ]; then
    echo -e "  Domain      : ${GREEN}${VPS_DOMAIN}${NC} (SSL via Let's Encrypt)"
    fi
    echo -e "  App Dir     : ${GREEN}${APP_DIR}${NC}"
    echo -e "  App User    : ${GREEN}${APP_USER}${NC}"
    echo -e "  Database    : ${GREEN}${DB_NAME}${NC}"
    echo -e "  UFW         : ${GREEN}$([ "${SKIP_UFW}" = "true" ] && echo "تم تجاوزها في LXC" || echo "يتطلب التحقق")${NC}"
    echo -e "${WHITE}=====================================================${NC}"
    echo ""
    read -t 30 -p "هل تريد بدء التثبيت؟ [Y/n] " CONFIRM_START </dev/tty || CONFIRM_START="y"
    echo ""
    if [[ "$CONFIRM_START" =~ ^[Nn]$ ]]; then
        print_info "أُلغي التثبيت"
        exit 0
    fi
}

# ============================================================================
# MAIN INSTALLATION PROCESS
# ============================================================================

run_installation() {
    print_step "Starting SALFANET RADIUS Installation"
    
    # Step 1: System Setup
    print_info "Running Step 1: System Setup..."
    source "$SCRIPT_DIR/install-system.sh"
    install_system || {
        print_error "System setup failed!"
        exit 1
    }
    
    # Step 2: Node.js Installation
    print_info "Running Step 2: Node.js Installation..."
    source "$SCRIPT_DIR/install-nodejs.sh"
    install_nodejs || {
        print_error "Node.js installation failed!"
        exit 1
    }
    
    # Step 3: MySQL Installation
    print_info "Running Step 3: MySQL Installation..."
    source "$SCRIPT_DIR/install-mysql.sh"
    install_mysql || {
        print_error "MySQL installation failed!"
        exit 1
    }
    
    # Step 4: Application Setup
    print_info "Running Step 4: Application Setup..."
    source "$SCRIPT_DIR/install-app.sh"
    install_app || {
        print_error "Application setup failed!"
        exit 1
    }
    
    # Step 4b: Redis Installation (cache + rate limiting)
    print_info "Running Step 4b: Redis Installation..."
    source "$SCRIPT_DIR/install-redis.sh"
    install_redis || {
        print_warning "Redis installation failed — application will use in-memory fallback"
        export REDIS_INSTALLED="false"
    }

    # Step 5: FreeRADIUS Installation
    print_info "Running Step 5: FreeRADIUS Installation..."
    source "$SCRIPT_DIR/install-freeradius.sh"
    install_freeradius || {
        print_error "FreeRADIUS installation failed!"
        exit 1
    }
    
    # Step 6: Nginx Configuration
    print_info "Running Step 6: Nginx Configuration..."
    source "$SCRIPT_DIR/install-nginx.sh"
    install_nginx || {
        print_error "Nginx configuration failed!"
        exit 1
    }
    
    bash "$SCRIPT_DIR/install-tunnel-helper.sh" "${APP_USER:-salfanet}" || exit 1

    # Step 7: PM2 & Build
    print_info "Running Step 7: PM2 Installation & Application Build..."
    source "$SCRIPT_DIR/install-pm2.sh"
    install_pm2_and_build || {
        print_error "PM2 installation or build failed!"
        exit 1
    }

    source "$SCRIPT_DIR/install-security.sh" || return 1
    install_security || return 1

    # Step 9: Auth Self-Heal (legacy-safe; ensures active SUPER_ADMIN exists)
    print_info "Running Step 9: Auth Self-Heal..."
    if [ -f "$SCRIPT_DIR/fix-auth-after-update.sh" ]; then
        APP_DIR="$APP_DIR" bash "$SCRIPT_DIR/fix-auth-after-update.sh" || {
            print_warning "Auth self-heal warning (continuing...)"
        }
    fi

    export APK_BUILT="false"
    export VPN_CLIENT_INSTALLED="false"

    verify_application_health mysql || { print_error "RP-01 راجع الخدمات ونقطتَي صحة التطبيق."; return 1; }
}

# ============================================================================
# FINALIZATION
# ============================================================================

create_installation_info() {
    local tmp
    tmp=$(mktemp) || return 1
    {
        printf 'حضرموت راديوس 2 — %s\n' "$(cat "$APP_DIR/VERSION")"
        printf 'مسار التطبيق %s\n' "$APP_DIR"
        printf 'التوقيت %s\n' "$SYSTEM_TIMEZONE"
        printf 'التثبيت %s\n' "$(date -Is)"
        printf 'الإعدادات محفوظة في ملف البيئة الخاص بالخدمة.\n'
    } > "$tmp"
    install -m 600 -o "$APP_USER" -g "$APP_GROUP" "$tmp" "$INSTALL_INFO_FILE" || { rm -f "$tmp"; return 1; }
    rm -f "$tmp"
    print_success "حُفظ ملخص التثبيت في $INSTALL_INFO_FILE"
}

show_final_summary() {
    print_success "اكتمل التثبيت. تحقق من صحة الخدمة قبل توصيل الراوترات."
    print_info "صفحة الدخول /admin/login"
    print_info "فحص الخدمة /api/health"
    print_info "راجع إعدادات HTTPS والمنطقة الزمنية وصلاحيات المستخدمين والنسخ الاحتياطية."
    print_info "لترقية نسخة قائمة راجع دليل الإصدار وشغّل deploy/deploy.sh من حزمة منفصلة."
    if [ "$DEPLOY_ENV" = lxc ]; then
        print_warning "تحقق من جدار الحماية وإتاحة المنافذ اللازمة على المضيف."
    fi
}

# ============================================================================
# MAIN EXECUTION
# ============================================================================

main() {
    local result
    # Pre-checks
    check_root
    check_directory
    detect_os

    check_fresh_radius || exit 1
    if [ -e "$APP_DIR/.env" ] || [ -L "$APP_DIR/.env" ] || [ -e "$APP_DIR/ecosystem.config.js" ]; then
        print_error "توجد نسخة قائمة. استخدم مسار الترقية لحفظ الإعدادات والبيانات."
        exit 1
    fi

    # Step 0: Pilih environment (auto-detect + konfirmasi user)
    select_environment

    # Initialize (user, IP)
    initialize_installer

    # Konfirmasi sebelum mulai
    confirm_installation

    # Validate the operator's live rules before provisioning network services.
    source "$SCRIPT_DIR/install-security.sh" || exit 1
    configure_ufw || { print_error "RP-01 راجع سياسة الحماية قبل بدء التثبيت."; exit 1; }
    prepare_initial_admin || exit 1
    # Run installation
    run_installation

    # Also propagate failures when main itself is called in a conditional.
    result=$?
    if (( result != 0 )); then return "$result"; fi

    # Finalize
    create_installation_info || exit 1
    show_final_summary

    # Log completion
    print_info "Installation log: $INSTALL_LOG"
}

# يستورد مثبّت Debian هذا الملف ويستدعي الوظيفة الرئيسية بعد إعداد خطواته.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    # يحتاج Debian إلى مثبّت MariaDB المخصّص له.
    if grep -q '^ID=debian$' /etc/os-release 2>/dev/null; then
        print_error "يعمل الخادم بنظام Debian. شغّل bash frontend/vps-install/vps-installer-debian.sh"
        exit 1
    fi
    main "$@"
fi
