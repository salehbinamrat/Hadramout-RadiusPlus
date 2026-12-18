#!/bin/bash
# ============================================================================
# SALFANET RADIUS - Step 3 untuk Debian: MariaDB
# ============================================================================
# Aman dijalankan ulang: tidak pernah menghapus paket, folder data, atau
# database. Database yang sudah ada dibackup lalu dipakai terus.
# ============================================================================

source "$(dirname "${BASH_SOURCE[0]}")/../common.sh"

MARIADB_TUNING_FILE="/etc/mysql/mariadb.conf.d/99-salfanet.cnf"

mariadb_diagnostics() {
    systemctl status mariadb --no-pager -l 2>/dev/null | tail -40 || true
    journalctl -u mariadb -n 60 --no-pager 2>/dev/null || true
}

wait_mariadb_ready() {
    local i
    for ((i=1; i<=30; i++)); do
        mysqladmin ping --silent >/dev/null 2>&1 && return 0
        sleep 2
    done
    return 1
}

# Percobaan dengan installer Ubuntu menjalankan `rm -rf /etc/mysql`. dpkg tidak
# mengembalikan file konfigurasi yang dihapus manual tanpa --force-confmiss.
repair_mariadb_config() {
    local PKGS="" pkg

    [ -f /etc/mysql/mariadb.cnf ] && return 0
    for pkg in mysql-common mariadb-common; do
        dpkg -s "$pkg" >/dev/null 2>&1 && PKGS="$PKGS $pkg"
    done
    [ -z "$PKGS" ] && return 0

    print_warning "إعدادات /etc/mysql غير مكتملة. جارٍ إعادة تثبيت $PKGS"
    apt-get install --reinstall -y -o Dpkg::Options::=--force-confmiss $PKGS
}

install_mariadb_server() {
    print_info "Installing MariaDB..."

    repair_mariadb_config || return 1

    apt-get install -y -o Dpkg::Options::=--force-confmiss default-mysql-server default-mysql-client || {
        print_error "Failed to install MariaDB"
        return 1
    }

    systemctl enable mariadb >/dev/null 2>&1 || true
    systemctl start mariadb || true

    if ! wait_mariadb_ready; then
        print_error "خدمة MariaDB متوقفة"
        mariadb_diagnostics
        return 1
    fi

    if ! mysql -u root -e "SELECT 1;" >/dev/null 2>&1; then
        print_error "تعذّر الدخول بحساب root إلى MariaDB. شغّل المثبت كمسؤول وتحقق بالأمر sudo mysql"
        return 1
    fi
}

create_mariadb_database() {
    print_info "Creating database and user..."

    # A new installation must not replace an existing schema or rotate an existing user's password.
    if ! [[ "$DB_NAME" =~ ^[a-zA-Z0-9_]+$ && "$DB_USER" =~ ^[a-zA-Z0-9_]+$ ]]; then
        print_error "اسم قاعدة البيانات أو حساب الخدمة غير مناسب للتثبيت."
        return 1
    fi
    local occupied
    occupied=$(mysql -N -B -u root -e "SELECT (SELECT COUNT(*) FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME='$DB_NAME') + (SELECT COUNT(*) FROM mysql.user WHERE User='$DB_USER' AND Host IN ('localhost','127.0.0.1','::1'))") || return 1
    if [ "$occupied" != 0 ]; then
        print_error "قاعدة البيانات أو حساب الخدمة موجود مسبقًا. أوقف التثبيت النظيف وراجع مسار الترقية."
        return 1
    fi

    mysql -u root <<EOF || return 1
CREATE DATABASE ${DB_NAME} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE USER '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASSWORD}';
CREATE USER '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASSWORD}';
CREATE USER '${DB_USER}'@'::1' IDENTIFIED BY '${DB_PASSWORD}';


GRANT ALL PRIVILEGES ON ${DB_NAME}.* TO '${DB_USER}'@'localhost';
GRANT ALL PRIVILEGES ON ${DB_NAME}.* TO '${DB_USER}'@'127.0.0.1';
GRANT ALL PRIVILEGES ON ${DB_NAME}.* TO '${DB_USER}'@'::1';
FLUSH PRIVILEGES;
EOF

    print_success "Database and user configured"
}

tune_mariadb() {
    local TOTAL_RAM_MB=$(( $(grep MemTotal /proc/meminfo | awk '{print $2}') / 1024 ))

    local BUFFER_POOL_MB=$(( TOTAL_RAM_MB / 4 ))
    [ "$BUFFER_POOL_MB" -lt 128  ] && BUFFER_POOL_MB=128
    [ "$BUFFER_POOL_MB" -gt 2048 ] && BUFFER_POOL_MB=2048

    local MAX_CONN=$(( TOTAL_RAM_MB / 20 ))
    [ "$MAX_CONN" -lt 50  ] && MAX_CONN=50
    [ "$MAX_CONN" -gt 300 ] && MAX_CONN=300

    print_info "MariaDB tuning: RAM=${TOTAL_RAM_MB}MB, buffer_pool=${BUFFER_POOL_MB}M, max_conn=${MAX_CONN}"

    mkdir -p "$(dirname "$MARIADB_TUNING_FILE")" /var/log/mysql
    chown mysql:adm /var/log/mysql

    cat > "$MARIADB_TUNING_FILE" <<EOF
# SALFANET RADIUS - dibuat oleh installer (RAM ${TOTAL_RAM_MB}MB)
[mysqld]
# Timezone (${SYSTEM_TIMEZONE})
default-time-zone = '${MYSQL_TZ_OFFSET}'
log_bin_trust_function_creators = 1

character-set-server  = utf8mb4
collation-server      = utf8mb4_unicode_ci

max_allowed_packet    = 64M
skip-name-resolve     = ON
wait_timeout          = 28800
interactive_timeout   = 28800
max_connections       = ${MAX_CONN}
thread_cache_size     = 16

innodb_buffer_pool_size        = ${BUFFER_POOL_MB}M
innodb_log_buffer_size         = 16M
innodb_flush_log_at_trx_commit = 2

tmp_table_size      = 64M
max_heap_table_size = 64M
join_buffer_size    = 2M
sort_buffer_size    = 2M

slow_query_log      = 1
slow_query_log_file = /var/log/mysql/slow.log
long_query_time     = 2
EOF

    if ! systemctl restart mariadb || ! wait_mariadb_ready; then
        print_warning "تعذّر تشغيل MariaDB بإعدادات الأداء. تم التراجع عنها"
        mv "$MARIADB_TUNING_FILE" "${MARIADB_TUNING_FILE}.disabled"
        systemctl restart mariadb || true
        if ! wait_mariadb_ready; then
            mariadb_diagnostics
            return 1
        fi
        mysql -u root -e "SET GLOBAL time_zone = '${MYSQL_TZ_OFFSET}';" || true
    fi
}

test_mariadb_connection() {
    print_info "Testing database connection..."

    if ! MYSQL_PWD="$DB_PASSWORD" mysql -u "$DB_USER" -e "USE ${DB_NAME}; SELECT 1;" >/dev/null; then
        print_error "Database socket connection test failed"
        return 1
    fi

    # Prisma tersambung lewat TCP
    if ! MYSQL_PWD="$DB_PASSWORD" mysql -h 127.0.0.1 -u "$DB_USER" -e "USE ${DB_NAME}; SELECT 1;" >/dev/null; then
        print_error "Database TCP connection test failed (127.0.0.1)"
        return 1
    fi

    print_success "Database connection test successful"
}

install_mariadb() {
    print_step "Step 3: Installing MariaDB"

    install_mariadb_server  || return 1
    create_mariadb_database || return 1
    tune_mariadb            || return 1
    test_mariadb_connection || return 1

    print_success "MariaDB installation and configuration completed"
    print_info "دخول مسؤول MariaDB محليًا بالأمر sudo mysql"

    save_install_info "DB_NAME" "$DB_NAME"
    save_install_info "DB_USER" "$DB_USER"
    return 0
}

if [ "${BASH_SOURCE[0]}" -ef "$0" ]; then
    check_root
    check_directory

    install_mariadb
fi
