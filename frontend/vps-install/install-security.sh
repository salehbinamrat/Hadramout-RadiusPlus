#!/bin/bash
# RP-01. Every required control must return its own status, even inside "if" or "||".
SECURITY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" || return 1
source "$SECURITY_DIR/common.sh" || return 1

verify_ssh_action() {
    local actions action actual
    actions=$(fail2ban-client get sshd actions) || return 1
    # Use the action actually loaded by the distribution. Debian 13 uses nftables.
    for action in nftables iptables-multiport; do
        if grep -Fxq "$action" <<<"$actions"; then
            case "$action" in
                nftables) nft list tables >/dev/null || return 1 ;;
                iptables-multiport) iptables -S INPUT >/dev/null || return 1 ;;
            esac
            actual=$(fail2ban-client get sshd action "$action" port) || return 1
            [[ $actual == "$1" ]] || return 1
            return 0
        fi
    done
    return 1
}

verify_jails() {
    local ports=$1
    systemctl is-enabled --quiet fail2ban &&
        systemctl is-active --quiet fail2ban &&
        fail2ban-client status sshd >/dev/null &&
        fail2ban-client status nginx-http-auth >/dev/null &&
        fail2ban-client status nginx-limit-req >/dev/null &&
        verify_ssh_action "$ports"
}

wait_for_fail2ban() {
    local attempt
    for attempt in {1..10}; do
        if fail2ban-client ping >/dev/null 2>&1; then return 0; fi
        sleep 1
    done
    return 1
}

install_fail2ban() {
    local ports file=/etc/fail2ban/jail.d/hadramout-radiusplus.local tmp created=false attempt
    ports=$(python3 -I "$SECURITY_DIR/security-policy.py" ssh) || {
        print_error "RP-01 تحقق من تطابق منافذ sshd -T مع مستمعي SSH الفعليين."
        return 1
    }
    if ! command -v fail2ban-client >/dev/null; then
        apt-get install -y fail2ban python3-systemd || return 1
    fi
    systemctl is-active --quiet nginx && test -f /var/log/nginx/error.log || return 1
    tmp=$(mktemp /etc/fail2ban/jail.d/.radiusplus.XXXXXXXX) || return 1
    if ! cat >"$tmp" <<EOF
# Managed by Hadramout RadiusPlus. Preserve operator settings in other files.
[sshd]
enabled = true
backend = systemd
port = $ports
maxretry = 5
bantime = 7200

[nginx-http-auth]
enabled = true
backend = polling
logpath = /var/log/nginx/error.log

[nginx-limit-req]
enabled = true
backend = polling
logpath = /var/log/nginx/error.log
maxretry = 10
EOF
    then
        rm -f -- "$tmp"
        return 1
    fi
    if ln -T -- "$tmp" "$file" 2>/dev/null; then
        created=true
    elif [[ ! -f "$file" || -L "$file" ]] || ! cmp -s "$tmp" "$file"; then
        rm -f -- "$tmp"
        print_error "RP-01 راجع الملف المحلي $file. لم يُستبدل."
        return 1
    fi
    rm -f -- "$tmp" || return 1
    if fail2ban-client -t && systemctl enable --now fail2ban && wait_for_fail2ban &&
        fail2ban-client reload >/dev/null; then
        for attempt in 1 2 3; do
            if verify_jails "$ports"; then return 0; fi
            if (( attempt < 3 )); then sleep 1; fi
        done
    fi
    # Undo only the file created by this invocation. Never replace jail.local.
    if [[ $created == true ]]; then
        rm -f -- "$file" && fail2ban-client reload >/dev/null ||
            print_error "RP-01 راجع استعادة إعداد fail2ban السابق يدويًا."
    fi
    return 1
}

configure_ufw() {
    # The firewall belongs to the operator. No reset, implicit enable, or blanket grants.
    local container status
    if [[ ${DEPLOY_ENV:-} == lxc && ${IS_CONTAINER:-} == true && ${SKIP_UFW:-} == true &&
          ${RADIUSPLUS_LXC_FIREWALL:-} == external ]] &&
        container=$(systemd-detect-virt --container) && [[ $container == lxc ]]; then
        if command -v ufw >/dev/null; then
            status=$(LC_ALL=C ufw status) || return 1
        else
            status='Status: inactive'
        fi
        if [[ $status == 'Status: inactive' ]]; then
            print_warning "RP-01 حماية LXC خارجية ولم تُفحص. لا توصل المشتركين قبل اختبار جدار المضيف."
            return 0
        fi
    fi
    python3 -I "$SECURITY_DIR/security-policy.py" firewall || {
        print_error "RP-01 راجع UFW وواجهة الإدارة ومصدر SSH وعناوين NAS المصرّح بها وفق دليل التثبيت. لم تتغير قواعدك."
        return 1
    }
}

secure_genieacs_nbi() {
    local listeners
    listeners=$(ss -H -ltn 'sport = :7557') || return 1
    if [[ -z $listeners ]]; then
        print_info "RP-01 لا يوجد مستمع NBI على المنفذ 7557. تم تجاوز فحص الربط."
        return 0
    fi
    # Check every IPv4 and IPv6 listener, including mixed loopback/wildcard binds.
    awk '$4 != "127.0.0.1:7557" && $4 != "[::1]:7557" {exit 1}' <<<"$listeners"
}

setup_cleanup_cron() {
    # The legacy task removes backups. Never schedule it or rewrite an operator's crontab.
    print_info "RP-01 تم تجاوز جدولة التنظيف التلقائي. تبقى مهام المشغّل كما هي."
    if [[ -e /usr/local/bin/salfanet-cleanup.sh || -e /etc/cron.d/salfanet-cleanup ]]; then
        return 1
    fi
    return 0
}

install_security() {
    local failed=0
    if ! configure_ufw; then
        print_error "RP-01 تعذّر إثبات سياسة الجدار. افحص ufw status verbose وعناوين المصادر."
        failed=1
    fi
    if ! install_fail2ban; then
        print_error "RP-01 تعذّر إثبات حماية SSH وNginx. افحص fail2ban-client -t وحالة الخدمة."
        failed=1
    fi
    if ! secure_genieacs_nbi; then
        print_error "RP-01 افحص مستمعي 7557 واضبط NBI_INTERFACE=127.0.0.1 قبل المتابعة."
        failed=1
    fi
    if ! setup_cleanup_cron; then
        print_warning "RP-01 راجع مهمة التنظيف القديمة قبل تشغيلها لحماية النسخ الاحتياطية."
    fi
    if (( failed )); then return 1; fi
    print_success "RP-01 اجتازت ضوابط الحماية المحلية المطلوبة الفحص."
}

verify_application_services() {
    local service
    for service in nginx "$1" freeradius; do
        systemctl is-active --quiet "$service" || {
            print_error "RP-01 افحص الخدمة $service عبر systemctl status قبل المتابعة."
            return 1
        }
    done
}

verify_application_health() {
    local endpoint response commit frontend_commit="" expected="${NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT:-}"
    verify_application_services "$1" || return 1
    for endpoint in 3000/api/hadramout-health 3001/api/health; do
        response=$(curl --noproxy '*' --silent --fail --max-time 5 "http://127.0.0.1:$endpoint") || return 1
        commit=$(node -e '
          let v;
          try { v = JSON.parse(require("node:fs").readFileSync(0, "utf8")) }
          catch { process.exit(1) }
          if (typeof v?.commit !== "string" || !/^(unknown|[0-9a-f]{40})$/.test(v.commit) ||
              (process.argv[1].startsWith("3001/") && (v.dbReady !== true || v.status !== "ok"))) process.exit(1)
          process.stdout.write(v.commit)' "$endpoint" <<<"$response") || return 1
        if [[ -n "$frontend_commit" && "$frontend_commit" != "$commit" ]] ||
           [[ -n "$expected" && ( "$expected" != "$commit" || "$commit" == unknown ) ]]; then
            print_error "RP-01 راجع بصمة البناء المطلوبة وأعد تشغيل الواجهة والخادم من النسخة نفسها."
            return 1
        fi
        frontend_commit="$commit"
    done
    # A legacy archive may expose no revision at either endpoint.
    if [[ "$frontend_commit" == unknown ]]; then
        print_warning "تعذّرت مطابقة بصمة البناء للحزمة القديمة. فحص الخدمات وحده لا يؤهّل لتحديث اللوحة."
    fi
    return 0
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    check_root
    install_security || exit 1
fi
