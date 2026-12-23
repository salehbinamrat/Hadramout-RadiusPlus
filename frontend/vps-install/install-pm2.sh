#!/bin/bash
# ============================================================================
# SALFANET RADIUS VPS Installer - PM2 & Build Module
# ============================================================================
# Step 7: Install PM2, build application, start with PM2
# ============================================================================

# Source common functions
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/common.sh"

# ============================================================================
# PM2 INSTALLATION
# ============================================================================

# This is a fresh install. A previous supervisor or a busy application port
# belongs to the operator. Never clear it or print process arguments.
rp_pm2_preflight() {
    local port busy units unit item
    for port in 3000 3001 4000; do
        busy=$(ss -H -lnt "sport = :$port") || {
            print_error "RP-01 تعذّر فحص منافذ التطبيق. تحقّق من توفر ss وصلاحيات القراءة."
            return 1
        }
        if [[ -n "$busy" ]]; then
            print_error "RP-01 المنفذ $port مستخدم. راجع الخدمة القائمة قبل التثبيت. لم تُوقف أي عملية."
            return 1
        fi
    done
    units=$(systemctl list-unit-files --type=service --no-legend --no-pager) || {
        print_error "RP-01 تعذّر فحص وحدات systemd. راجع حالة مدير الخدمات."
        return 1
    }
    while read -r unit _; do
        if [[ "$unit" == "pm2-$APP_USER.service" ]]; then
            print_error "RP-01 توجد وحدة PM2 سابقة لحساب الخدمة. راجع مسار الترقية بدل استبدالها."
            return 1
        fi
    done <<<"$units"
    for item in pm2.pid rpc.sock pub.sock dump.pm2 dump.pm2.bak; do
        if [[ -L "$1/.pm2" || -e "$1/.pm2/$item" || -L "$1/.pm2/$item" ]]; then
            print_error "RP-01 توجد حالة PM2 محفوظة أو نشطة. افحصها بحساب الخدمة واستخدم مسار الترقية."
            return 1
        fi
    done
    return 0
}

rp_pm2_home() {
    local account home
    account=$(getent passwd "$APP_USER") || return 1
    home=$(cut -d: -f6 <<<"$account") || return 1
    [[ -n "$APP_USER" && "${account%%:*}" == "$APP_USER" && "$home" == /* && "$home" != / ]] || return 1
    printf '%s\n' "$home"
}

install_pm2() {
    local home
    home=$(rp_pm2_home) || { print_error "RP-01 راجع حساب الخدمة ومجلده المنزلي."; return 1; }
    rp_pm2_preflight "$home" || return 1
    if ! command -v pm2 >/dev/null; then
        npm install -g pm2 || { print_error "تعذّر تثبيت PM2."; return 1; }
    fi
    # Avoid starting a root daemon to query a version or recursively changing
    # the permissions of the system-wide Node installation and the user's home.
    sudo -Hu "$APP_USER" sh -ec '
        umask 077
        command -v pm2 >/dev/null
        node --version >/dev/null
        mkdir -p "$HOME/.pm2/logs" "$HOME/.pm2/pids"
    ' || {
        print_error "RP-01 تحقّق من تشغيل Node وPM2 وصلاحيات المجلد المنزلي بحساب الخدمة."
        return 1
    }
}

# ============================================================================
# SWAP CONFIGURATION
# ============================================================================

check_and_create_swap() {
    print_info "Checking memory and swap..."
    
    local TOTAL_MEM=$(free -m | awk 'NR==2{printf "%s", $2}')
    local AVAILABLE_MEM=$(free -m | awk 'NR==2{printf "%s", $7}')
    
    print_info "System memory: ${TOTAL_MEM}MB total, ${AVAILABLE_MEM}MB available"
    
    if [ "$TOTAL_MEM" -lt "3000" ]; then
        print_warning "Low memory system detected (< 3GB RAM) — creating swap for build safety"
        
        if [ ! -f /swapfile ]; then
            print_info "Creating 2GB swap file (one-time setup, 2-3 minutes)..."
            
            dd if=/dev/zero of=/swapfile bs=1M count=2048 status=progress 2>&1 | grep -v "records"
            chmod 600 /swapfile
            mkswap /swapfile
            swapon /swapfile
            echo '/swapfile none swap sw 0 0' >> /etc/fstab
            
            print_success "Swap file created and activated"
            free -h
        else
            print_success "Swap file already exists"
            swapon /swapfile 2>/dev/null || true
        fi
    else
        print_success "Sufficient memory available"
    fi
}

# ============================================================================
# APPLICATION BUILD
# ============================================================================

build_application() {
    print_step "Building Next.js applications (frontend + backend, 5-10 minutes)"
    
    cd ${APP_DIR} || {
        print_error "Failed to change to ${APP_DIR}"
        return 1
    }
    
    # Verify prerequisites
    if [ ! -d "frontend/node_modules" ] || [ ! -d "backend/node_modules" ]; then
        print_error "node_modules not found in frontend/ or backend/! Run install-app.sh first"
        return 1
    fi
    
    pnpm --filter @salfanet/shared-types build || return 1
    # Clean previous builds
    print_info "Cleaning previous build artifacts..."
    rm -rf frontend/.next frontend/.turbo frontend/node_modules/.cache 2>/dev/null || true
    rm -rf backend/.next backend/.turbo backend/node_modules/.cache 2>/dev/null || true
    print_success "Build cache cleared"
    
    # Free memory before build (critical for 2GB RAM VPS)
    print_info "Freeing memory before build..."
    pm2 stop all 2>/dev/null || true
    sync && echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true
    local FREE_MEM=$(free -m | awk 'NR==2{printf "%s", $7}')
    print_info "Available memory: ${FREE_MEM}MB"
    
    # -----------------------------------------------------------------------
    # Build BACKEND (API routes + Prisma + services) — port 3001
    # -----------------------------------------------------------------------
    print_info "Starting backend Next.js build (API + Prisma)..."
    print_info "Building with Node.js memory limit: 1.5GB"
    echo ""
    
    if ( cd ${APP_DIR}/backend && \
         npx prisma generate && \
         NEXT_TELEMETRY_DISABLED=1 PRISMA_HIDE_UPDATE_MESSAGE=true \
         NODE_OPTIONS='--max-old-space-size=1536' pnpm run build ) > /tmp/build-backend.log 2>&1; then
        print_success "Backend build completed successfully!"
    else
        print_error "Backend build failed!"
        echo ""
        print_info "Build error details:"
        echo "=========================================="
        grep -i "error" /tmp/build-backend.log | tail -20 || tail -30 /tmp/build-backend.log
        echo "=========================================="
        echo ""
        print_info "Common solutions:"
        echo "  1. Ensure you have enough memory/swap"
        echo "  2. Check full log: cat /tmp/build-backend.log"
        echo "  3. Try manual build: cd ${APP_DIR}/backend && npx prisma generate && NODE_OPTIONS='--max-old-space-size=1536' npx next build"
        return 1
    fi
    
    # Verify backend build output
    if [ ! -d "${APP_DIR}/backend/.next" ]; then
        print_error "backend/.next directory not created! Build may have failed."
        return 1
    fi
    print_success "backend/.next build directory verified"

    # -----------------------------------------------------------------------
    # REQUIRED for Next.js standalone mode (monorepo): copy public/ and
    # .next/static/ into .next/standalone/backend/ so the standalone
    # server.js can serve them. Without this, static assets 404.
    # See: https://nextjs.org/docs/app/api-reference/next-config-js/output#automatically-copying-traced-files
    # -----------------------------------------------------------------------
    if [ -d "${APP_DIR}/backend/.next/standalone" ]; then
        print_info "Copying backend public assets into standalone bundle..."

        if [ -d "${APP_DIR}/backend/public" ]; then
            mkdir -p ${APP_DIR}/backend/.next/standalone/backend/public
            cp -r ${APP_DIR}/backend/public/. ${APP_DIR}/backend/.next/standalone/backend/public/
            print_success "backend/public copied → .next/standalone/backend/public/"
        fi

        if [ -d "${APP_DIR}/backend/.next/static" ]; then
            mkdir -p ${APP_DIR}/backend/.next/standalone/backend/.next
            cp -r ${APP_DIR}/backend/.next/static ${APP_DIR}/backend/.next/standalone/backend/.next/static/
            print_success "backend/.next/static copied → .next/standalone/backend/.next/static/"
        fi

        # Copy .env into standalone dir so the standalone server picks it up
        if [ -f "${APP_DIR}/backend/.env" ]; then
            install -m 600 "$APP_DIR/backend/.env" "$APP_DIR/backend/.next/standalone/backend/.env" || return 1
            print_success "backend/.env copied → .next/standalone/backend/.env"
        fi
    else
        print_warning "backend/.next/standalone not found — skipping asset copy (non-standalone build?)"
    fi

    # -----------------------------------------------------------------------
    # Build FRONTEND (UI + NextAuth routes) — port 3000
    # -----------------------------------------------------------------------
    print_info "Starting frontend Next.js build (UI + NextAuth)..."
    print_info "Building with Node.js memory limit: 1.5GB"
    echo ""
    
    if ( cd ${APP_DIR}/frontend && \
         NEXT_TELEMETRY_DISABLED=1 \
         NODE_OPTIONS='--max-old-space-size=1536' pnpm run build ) > /tmp/build-frontend.log 2>&1; then
        print_success "Frontend build completed successfully!"
    else
        print_error "Frontend build failed!"
        echo ""
        print_info "Build error details:"
        echo "=========================================="
        grep -i "error" /tmp/build-frontend.log | tail -20 || tail -30 /tmp/build-frontend.log
        echo "=========================================="
        echo ""
        print_info "Common solutions:"
        echo "  1. Ensure you have enough memory/swap"
        echo "  2. Check full log: cat /tmp/build-frontend.log"
        echo "  3. Try manual build: cd ${APP_DIR}/frontend && NODE_OPTIONS='--max-old-space-size=1536' npx next build"
        return 1
    fi
    
    # Verify frontend build output
    if [ ! -d "${APP_DIR}/frontend/.next" ]; then
        print_error "frontend/.next directory not created! Build may have failed."
        return 1
    fi
    print_success "frontend/.next build directory verified"

    # -----------------------------------------------------------------------
    # REQUIRED for Next.js standalone mode (monorepo): copy public/ and
    # .next/static/ into .next/standalone/frontend/ so the standalone
    # server.js can serve them. Without this, PWA manifests, sw.js, and
    # all static assets 404.
    # -----------------------------------------------------------------------
    if [ -d "${APP_DIR}/frontend/.next/standalone" ]; then
        print_info "Copying frontend public assets into standalone bundle..."

        if [ -d "${APP_DIR}/frontend/public" ]; then
            mkdir -p ${APP_DIR}/frontend/.next/standalone/frontend/public
            cp -r ${APP_DIR}/frontend/public/. ${APP_DIR}/frontend/.next/standalone/frontend/public/
            print_success "frontend/public copied → .next/standalone/frontend/public/"
        fi

        if [ -d "${APP_DIR}/frontend/.next/static" ]; then
            mkdir -p ${APP_DIR}/frontend/.next/standalone/frontend/.next
            cp -r ${APP_DIR}/frontend/.next/static ${APP_DIR}/frontend/.next/standalone/frontend/.next/static/
            print_success "frontend/.next/static copied → .next/standalone/frontend/.next/static/"
        fi

        # Copy .env into standalone dir so the standalone server picks it up
        if [ -f "${APP_DIR}/frontend/.env" ]; then
            install -m 600 "$APP_DIR/frontend/.env" "$APP_DIR/frontend/.next/standalone/frontend/.env" || return 1
            print_success "frontend/.env copied → .next/standalone/frontend/.env"
        fi
    else
        print_warning "frontend/.next/standalone not found — skipping asset copy (non-standalone build?)"
    fi
}

# ============================================================================
# PM2 CONFIGURATION
# ============================================================================

create_pm2_config() {
    print_info "Creating PM2 ecosystem file..."

    # Prefer the production-tuned config shipped with the app
    if [ -f "${APP_DIR}/production/ecosystem.config.js" ]; then
        cp "${APP_DIR}/production/ecosystem.config.js" "${APP_DIR}/ecosystem.config.js"
        print_success "PM2 ecosystem file copied from production/ecosystem.config.js"
    else
        # Fallback: generate a complete config with all required services
        print_info "production/ecosystem.config.js not found, generating fallback..."
        cat > ${APP_DIR}/ecosystem.config.js <<'EOF'
const APP_DIR = process.env.APP_DIR || '/var/www/salfanet-radius';
module.exports = {
  apps: [
    {
      name: 'salfanet-frontend',
      script: 'frontend/.next/standalone/frontend/server.js',
      cwd: APP_DIR,
      instances: 1,
      exec_mode: 'cluster',
      watch: false,
      max_memory_restart: '450M',
      node_args: ['--max-old-space-size=400','--max-semi-space-size=8','--optimize-for-size'],
      env: { NODE_ENV: 'production', NODE_OPTIONS: '--max-old-space-size=400', PORT: 3000, HOSTNAME: '127.0.0.1', TZ: 'Asia/Aden' },
      error_file: './logs/frontend-error.log',
      out_file: './logs/frontend-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      autorestart: true,
      max_restarts: 10,
      min_uptime: '10s',
    },
    {
      name: 'salfanet-backend',
      script: 'backend/.next/standalone/backend/server.js',
      cwd: APP_DIR,
      instances: 1,
      exec_mode: 'cluster',
      watch: false,
      // Well above the 400 MB heap: RSS also counts Next.js native memory,
      // and a 450M limit killed the backend on every busy minute.
      max_memory_restart: '768M',
      node_args: ['--max-old-space-size=400','--max-semi-space-size=8','--optimize-for-size'],
      env: { NODE_ENV: 'production', NODE_OPTIONS: '--max-old-space-size=400', PORT: 3001, HOSTNAME: '127.0.0.1', TZ: 'Asia/Aden' },
      error_file: './logs/backend-error.log',
      out_file: './logs/backend-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      autorestart: true,
      max_restarts: 10,
      min_uptime: '10s',
    },
    {
      name: 'salfanet-cron',
      // tsx's JS entry point, as in deploy/ecosystem.config.js. pnpm's .bin/tsx
      // is a POSIX shell script; PM2 ran it with node and the cron crashed on
      // every start with a SyntaxError. (runner-wrapper.cjs's require('tsx/cjs')
      // hook does not apply the @/* path aliases, so the CLI is used.)
      script: 'backend/node_modules/tsx/dist/cli.mjs',
      args: ['backend/cron-runner.ts'],
      interpreter: 'node',
      cwd: APP_DIR,
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '150M',
      node_args: ['--max-old-space-size=120','--max-semi-space-size=4','--optimize-for-size'],
      env: { NODE_ENV: 'production', NODE_OPTIONS: '--max-old-space-size=120', TZ: 'Asia/Aden' },
      error_file: './logs/cron-error.log',
      out_file: './logs/cron-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      autorestart: true,
      max_restarts: 5,
      min_uptime: '10s',
      restart_delay: 5000
    },
    {
      name: 'salfanet-wa',
      script: './backend/wa-service.js',
      cwd: APP_DIR,
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '200M',
      node_args: ['--max-old-space-size=180','--max-semi-space-size=4'],
      env: { NODE_ENV: 'production', NODE_OPTIONS: '--max-old-space-size=180', WA_SERVICE_PORT: 4000, WA_AUTH_DIR: '/var/data/salfanet/baileys_auth', TZ: 'Asia/Aden' },
      error_file: './logs/wa-error.log',
      out_file: './logs/wa-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      autorestart: true,
      max_restarts: 10,
      min_uptime: '5s',
      restart_delay: 3000
    }
  ]
};
EOF
        print_success "PM2 ecosystem file generated (fallback)"
    fi

    mkdir -p ${APP_DIR}/logs
    print_success "PM2 ecosystem configured (salfanet-frontend + salfanet-backend + salfanet-cron + salfanet-wa)"
}

start_pm2_app() {
    local home part
    source "$SCRIPT_DIR/pm2-readiness.sh" || return 1
    home=$(rp_pm2_home) || { print_error "RP-01 تعذّر تحديد مجلد حساب الخدمة."; return 1; }
    # Recheck after the build in case a port or account became occupied.
    rp_pm2_preflight "$home" || return 1
    print_info "Starting applications (frontend + backend + cron) with PM2 as user: ${APP_USER}..."
    
    cd "$APP_DIR" || return 1
    
    # Ensure ownership is correct
    chown -R "$APP_USER:$APP_GROUP" "$APP_DIR" || return 1
    chmod 600 "$APP_DIR/.env" "$APP_DIR/ecosystem.config.js" || return 1
    
    for part in backend frontend; do
        [ -f "$APP_DIR/$part/.next/standalone/$part/server.js" ] || {
            print_error "ملفات تشغيل $part غير مكتملة."
            return 1
        }
    done
    # The ecosystem already includes cron and WhatsApp. Starting WhatsApp again
    # here can reset a healthy process before its configuration is saved.
    if ! sudo -Hu "$APP_USER" pm2 start ecosystem.config.js >/dev/null 2>&1; then
        print_error "RP-01 تعذّر بدء عمليات PM2. راجع سجل مدير العمليات محليًا بحساب الخدمة."
        return 1
    fi
    sleep 5
    rp_pm2_processes "$APP_USER" "$APP_DIR" live || {
        print_error "RP-01 تحقّق من تشغيل الواجهة والخادم والمهام وواتساب مرة واحدة من مسار التطبيق."
        return 1
    }
    sudo -Hu "$APP_USER" pm2 save >/dev/null 2>&1 || {
        print_error "RP-01 فشل حفظ عمليات PM2. افحص المساحة وصلاحيات مجلد الخدمة."
        return 1
    }
    # Do not register an invalid dump for the next boot.
    rp_pm2_processes "$APP_USER" "$APP_DIR" saved || {
        print_error "RP-01 لم يثبت حفظ العمليات الأربع. راجع ملف dump.pm2 بحساب الخدمة دون نشر محتوياته."
        return 1
    }
    sudo pm2 startup systemd -u "$APP_USER" --hp "$home" >/dev/null 2>&1 || {
        print_error "RP-01 تعذّر إعداد PM2 للإقلاع. راجع تثبيت PM2 ووحدة systemd لحساب الخدمة."
        return 1
    }
    rp_pm2_boot_unit "$APP_USER" || {
        print_error "RP-01 تحقّق من تمكين pm2-$APP_USER.service ومطابقة حسابها لحساب الخدمة."
        return 1
    }
    print_success "اجتازت عمليات PM2 وفحوص الحفظ وإعداد الإقلاع الاختبار. يلزم اختبار إعادة التشغيل مستقلًا."
}

start_cron_service() {
    print_info "Cron service will be started via ecosystem.config.js"
    
    # Check if the tsx cron runner exists
    if [ ! -f "${APP_DIR}/backend/cron-runner.ts" ]; then
        print_warning "backend/cron-runner.ts not found (cron service will be skipped)"
        return 0
    fi
    
    print_success "Cron service configured in ecosystem.config.js (tsx runner)"
}

run_post_install_fixes() {
    print_step "Running post-installation fixes"
    
    cd ${APP_DIR}/backend || return 1
    
    # Fix emoji encoding
    if [ -f "prisma/seeds/fix-emoji.js" ]; then
        print_info "Fixing emoji encoding..."
        node prisma/seeds/fix-emoji.js && print_success "Emoji template fixed" || print_warning "Failed to fix emoji"
    fi
    
    # Seed notification templates
    if [ -f "prisma/seeds/seed-templates.js" ]; then
        print_info "Seeding notification templates..."
        node prisma/seeds/seed-templates.js && print_success "Notification templates seeded" || print_warning "Failed to seed templates"
    fi
    
    # Update voucher template
    if [ -f "prisma/seeds/seed-voucher.js" ]; then
        print_info "Updating voucher template..."
        node prisma/seeds/seed-voucher.js && print_success "Voucher template updated" || print_warning "Failed to update voucher"
    fi
    
    # Enable FreeRADIUS REST module now that app is running
    print_info "Enabling FreeRADIUS REST module..."
    local FR_CONFIG_DIR="/etc/freeradius/3.0"
    if [ ! -d "$FR_CONFIG_DIR" ]; then
        FR_CONFIG_DIR="/etc/freeradius"
    fi
    
    if [ -f "${FR_CONFIG_DIR}/mods-available/rest" ]; then
        ln -sf ${FR_CONFIG_DIR}/mods-available/rest ${FR_CONFIG_DIR}/mods-enabled/rest
        print_info "Restarting FreeRADIUS to apply REST module..."
        systemctl restart freeradius 2>/dev/null && print_success "FreeRADIUS REST module enabled" || print_warning "Failed to restart FreeRADIUS"
    fi
    
    print_success "Post-installation fixes completed"
}

create_deployment_script() {
    # Require the staged updater and migration entry point before installing the launcher.
    grep -Fq 'exec prisma migrate deploy' "$APP_DIR/deploy/deploy.sh" || return 1
    cat > "$APP_DIR/deploy.sh" <<'EOFSCRIPT'
#!/bin/bash
set -euo pipefail
[ "$#" = 1 ] && [ -f "$1/deploy/deploy.sh" ] || { echo 'حدّد مسار النسخة الجديدة المفكوكة.' >&2; exit 2; }
exec bash "$1/deploy/deploy.sh"
EOFSCRIPT
    chmod 750 "$APP_DIR/deploy.sh"
}

install_pm2_and_build() {
    print_step "Step 7: Install PM2, Build & Start Application"
    
    install_pm2 || return 1
    check_and_create_swap
    create_pm2_config || return 1
    build_application || return 1
    start_pm2_app || return 1
    start_cron_service || return 1
    run_post_install_fixes || return 1
    if [ -z "${RADIUSPLUS_PANEL_SHA:-}" ]; then
        create_deployment_script || return 1
    fi
    
    print_success "PM2 installation and application deployment completed"
    
    echo ""
    print_info "Application Status (as ${APP_USER}):"
    sudo su - ${APP_USER} -c 'pm2 list'
    echo ""
    print_info "View logs:"
    echo "  sudo su - ${APP_USER} -c 'pm2 logs salfanet-frontend'"
    echo "  sudo su - ${APP_USER} -c 'pm2 logs salfanet-backend'"
    echo "  sudo su - ${APP_USER} -c 'pm2 logs salfanet-cron'"
    echo ""
    print_info "Restart application:"
    echo "  sudo su - ${APP_USER} -c 'pm2 restart salfanet-frontend'"
    echo "  sudo su - ${APP_USER} -c 'pm2 restart salfanet-backend'"
    echo "  sudo su - ${APP_USER} -c 'pm2 restart all'"
    
    return 0
}

# Main execution if run directly
if [ "${BASH_SOURCE[0]}" -ef "$0" ]; then
    check_root
    check_directory
    
    install_pm2_and_build
fi
