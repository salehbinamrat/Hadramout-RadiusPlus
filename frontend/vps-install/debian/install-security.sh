#!/bin/bash
source "$(dirname "${BASH_SOURCE[0]}")/../install-security.sh" || return 1

prepare_debian_fail2ban() {
    # Minimal Debian images use the journal instead of /var/log/auth.log.
    if ! command -v fail2ban-client >/dev/null || ! /usr/bin/python3 -I -c 'import systemd.journal' 2>/dev/null; then
        apt-get install -y fail2ban python3-systemd || return 1
    fi
    if grep -Eq '^[[:space:]]*banaction[[:space:]]*=[[:space:]]*nftables' /etc/fail2ban/jail.d/defaults-debian.conf &&
        ! command -v nft >/dev/null; then
        apt-get install -y nftables || return 1
    fi
    return 0
}

install_security_debian() {
    prepare_debian_fail2ban || {
        print_error "RP-01 تعذّر تجهيز fail2ban وpython3-systemd وأداة الجدار المطلوبة. راجع مصادر حزم Debian."
        return 1
    }
    install_security || return 1
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    check_root
    install_security_debian || exit 1
fi
