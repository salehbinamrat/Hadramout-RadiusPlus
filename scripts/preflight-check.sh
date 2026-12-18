#!/usr/bin/env bash
# Hadramout RADIUS 2 — Production Pre-Flight Readiness Check (Read-Only)
# Checks environment secrets, MariaDB migrations, FreeRADIUS priority/resilience,
# system binaries, timezone, and disk headroom WITHOUT mutating anything.

set -u

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
PASS=0
WARN=0
FAIL=0

ok()   { echo "[OK]   $1"; PASS=$((PASS + 1)); }
warn() { echo "[WARN] $1"; WARN=$((WARN + 1)); }
fail() { echo "[FAIL] $1"; FAIL=$((FAIL + 1)); }

echo "================================================================"
echo "  فحص الجاهزية التشغيلية المسبق — حضرموت RADIUS 2 (للقراءة فقط)"
echo "  المسار: $APP_DIR"
echo "================================================================"

# Load .env if present (read-only)
for env_file in "$APP_DIR/backend/.env" "$APP_DIR/.env"; do
  if [ -f "$env_file" ]; then
    set -a
    # shellcheck disable=SC1090
    source "$env_file" 2>/dev/null || true
    set +a
    ok "تم تحميل ملف البيئة: $env_file"
    break
  fi
done

# 1. Critical security keys
if [ -n "${NEXTAUTH_SECRET:-}" ] && [ "${#NEXTAUTH_SECRET}" -ge 16 ]; then
  ok "NEXTAUTH_SECRET مضبوط بطول آمن."
else
  fail "NEXTAUTH_SECRET غير مضبوط أو قصير (< 16 حرفًا)."
fi

if [ -n "${SECRET_VAULT_KEY:-}" ] && [ "${#SECRET_VAULT_KEY}" -ge 16 ]; then
  ok "SECRET_VAULT_KEY مضبوط لتشفير أسرار الراوترات والمزودين."
else
  warn "SECRET_VAULT_KEY غير مضبوط مستقلًا (يُنصح بضبطه قبل الإنتاج)."
fi

if [ -n "${BACKUP_ENCRYPTION_KEY:-}" ] && [ "${#BACKUP_ENCRYPTION_KEY}" -ge 16 ]; then
  ok "BACKUP_ENCRYPTION_KEY مضبوط مستقلًا عن NEXTAUTH_SECRET."
else
  warn "BACKUP_ENCRYPTION_KEY غير مضبوط مستقلًا (تدوير NEXTAUTH_SECRET قد يؤثر على النسخ القديمة)."
fi

# 2. Timezone check
SYS_TZ="$(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null || echo "${TZ:-unknown}")"
if [ "$SYS_TZ" = "Asia/Aden" ] || [ "${TZ:-}" = "Asia/Aden" ]; then
  ok "المنطقة الزمنية مضبوطة على Asia/Aden."
else
  warn "المنطقة الزمنية الحالية ($SYS_TZ) ليست Asia/Aden — يُنصح بتوحيدها على Asia/Aden."
fi

# 3. Required system binaries
for bin in node pnpm mysqldump mysql nginx; do
  if command -v "$bin" >/dev/null 2>&1; then
    ok "الأداة متوفرة: $bin ($(command -v "$bin"))"
  else
    warn "الأداة غير موجودة في PATH: $bin"
  fi
done

if command -v radclient >/dev/null 2>&1; then
  ok "أداة CoA Disconnect متوفرة: radclient"
else
  warn "أداة radclient غير مثبتة (مطلوبة لقطع الجلسات الفوري عبر CoA)."
fi

# 4. FreeRADIUS systemd priority drop-in & buffered-sql
if [ -f "/etc/systemd/system/freeradius.service.d/freeradius-priority.conf" ] || \
   [ -f "/etc/systemd/system/freeradius.service.d/priority.conf" ]; then
  ok "ملف أولوية موارد FreeRADIUS مثبّت في systemd."
else
  warn "لم يُثبّت deploy/freeradius/freeradius-priority.conf بعد في /etc/systemd/system/freeradius.service.d/."
fi

if systemctl is-active --quiet freeradius 2>/dev/null; then
  ok "خدمة FreeRADIUS تعمل حاليًا (active)."
else
  warn "تعذر التحقق من تشغيل خدمة FreeRADIUS عبر systemctl."
fi

# 5. Disk headroom check (>= 15% free)
FREE_PCT="$(df -P "$APP_DIR" | awk 'NR==2 { gsub("%","",$5); print 100 - $5 }')"
if [ -n "$FREE_PCT" ] && [ "$FREE_PCT" -ge 15 ]; then
  ok "مساحة القرص الحرة كافية (${FREE_PCT}% متاحة)."
else
  fail "مساحة القرص الحرة منخفضة جدًا (${FREE_PCT:-غير معروف}% متاحة — الحد الأدنى الموصى به 15%)."
fi

# 6. Prisma migration status (read-only)
if [ -n "${DATABASE_URL:-}" ] && command -v pnpm >/dev/null 2>&1; then
  if (cd "$APP_DIR/backend" && pnpm exec prisma migrate status >/dev/null 2>&1); then
    ok "حالة ترحيلات Prisma متطابقة مع قاعدة البيانات."
  else
    warn "توجد ترحيلات Prisma معلّقة أو تعذر الاتصال بقاعدة البيانات — نفّذ: pnpm --filter @salfanet/backend exec prisma migrate deploy"
  fi
else
  warn "تم تخطي فحص prisma migrate status (DATABASE_URL أو pnpm غير متوفر)."
fi

echo "================================================================"
echo "  الملخص: نجح=$PASS | تحذير=$WARN | فشل=$FAIL"
echo "================================================================"

if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
