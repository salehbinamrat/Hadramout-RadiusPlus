#!/bin/bash
# Offline-source upgrade. Run from a verified, separately unpacked V24 release.
# Git updates without schema changes continue to use safe-update/worker.sh.
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
[ "$(id -u)" = 0 ] || { echo 'يتطلب التحديث حساب إدارة الخادم.' >&2; exit 2; }
SOURCE=$(cd "$(dirname "$0")/.." && pwd -P)
APP=/var/www/salfanet-radius
LIB="$SOURCE/frontend/vps-install/safe-update"
STATE=/var/lib/hadramout-update
PRIVATE=$STATE/private
[ "$SOURCE" != "$APP" ] && [ ! -L "$APP" ] && [ -d "$APP" ] || { echo 'فك الإصدار في مجلد مستقل أولًا.' >&2; exit 2; }
[ "$(cat "$SOURCE/VERSION")" = 24.0.3 ]
OLD=$(node -p 'require(process.argv[1]).version' "$APP/package.json")
# A 23.x database still needs a separate rehearsed schema transition.
[[ "$OLD" = 24.0.0 || "$OLD" = 24.0.1 || "$OLD" = 24.0.2 ]] || { echo 'الإصدار القائم غير مدعوم لهذه الترقية.' >&2; exit 2; }
for cmd in sha256sum tar df du mariadb mariadb-dump mariadb-check mariadb-install-db mariadbd curl flock pm2 pnpm rsync runuser node; do command -v "$cmd" >/dev/null; done
USER_APP=$(stat -c %U "$APP")
[[ "$USER_APP" =~ ^[a-z_][a-z0-9_-]*$ && "$USER_APP" != root ]]
HOME_APP=$(getent passwd "$USER_APP" | cut -d: -f6)
as_app() {
  runuser -u "$USER_APP" -- env -i PATH="$PATH" HOME="$HOME_APP" USER="$USER_APP" LANG=C.UTF-8 NEXT_TELEMETRY_DISABLED=1 "$@"
}
[ ! -L "$STATE" ]
if [ ! -d "$STATE" ]; then install -d -m 711 "$STATE"; fi
runuser -u mysql -- test -x "$STATE"
[ ! -L "$PRIVATE" ]
install -d -m 700 "$PRIVATE"
# The same lock order as the request/rollback supervisor. Do not interleave an
# archive update with a panel request that is waiting for its worker to start.
exec 9>"$PRIVATE/request.lock"
flock -n 9 || exit 1
exec 8>"$PRIVATE/worker.lock"
flock -n 8 || exit 1
if [ -f "$STATE/status.json" ]; then
  node -e 'try { const s=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));
    if(!["done","error"].includes(s.phase)||(s.step==="rollback"&&s.errorCode!=="recovered")) process.exit(1) } catch {process.exit(1)}' "$STATE/status.json"
fi
[ ! -e "$PRIVATE/swap.journal" ] && [ ! -e "$PRIVATE/v24.journal" ] || exit 1
DB=$(as_app node -e 'try{const u=new URL(require("node:util").parseEnv(require("node:fs").readFileSync(process.argv[1],"utf8")).DATABASE_URL);
 if(u.protocol!=="mysql:"||!["localhost","127.0.0.1"].includes(u.hostname)||!["","3306"].includes(u.port)||u.searchParams.has("socket")||!/^\/[A-Za-z0-9_]+$/.test(u.pathname))process.exit(1);
 process.stdout.write(u.pathname.slice(1))}catch{process.exit(1)}' "$APP/.env")
dbquery() { mariadb --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot -BN "$DB" -e "$1"; }
# Verify individual migration checksums before touching services, then again at the handoff.
verify_history() {
  dbquery "SELECT migration_name,checksum,IF(finished_at IS NULL,0,1),DATE_FORMAT(started_at,'%Y%m%d%H%i%s.%f') FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY started_at" |
    node "$SOURCE/deploy/check-migration-history.mjs" "$1" "$2"
}
verify_history "$OLD" "$SOURCE"
# Conservative minimum based on current installation and SQL data volume.
app_kib=$(du -sk "$APP" | awk '{print $1}')
db_kib=$(dbquery "SELECT CEIL(COALESCE(SUM(data_length+index_length),0)/1024) FROM information_schema.tables WHERE table_schema=DATABASE()")
stage_kib=$(df -Pk /var/www | awk 'END {print $4}')
restore_kib=$(df -Pk "$STATE" | awk 'END {print $4}')
for value in "$app_kib" "$db_kib" "$stage_kib" "$restore_kib"; do [[ "$value" =~ ^[0-9]+$ ]] || exit 1; done
stage_required=$((app_kib + 1048576))
restore_required=$((db_kib * 3 + app_kib * 2 + 262144))
if [ "$(stat -c %d /var/www)" = "$(stat -c %d "$STATE")" ]; then
  stage_required=$((stage_required+restore_required))
fi
if ((stage_kib < stage_required || restore_kib < restore_required)); then
  echo "المساحة لا تكفي لتجهيز التطبيق والتحقق من نسخة قاعدة البيانات." >&2
  exit 1
fi
SERVICES=(salfanet-backend salfanet-frontend salfanet-cron salfanet-wa)
for name in "${SERVICES[@]}"; do as_app pm2 describe "$name" >/dev/null; done
STAMP=$(date +%s)-$$
STAGE=/var/www/.v24-stage-$STAMP
PREVIOUS=/var/www/.v24-previous-$STAMP
BACKUP=$PRIVATE/backup-$STAMP
mkdir -m 700 "$STAGE" "$BACKUP"
chown "$USER_APP" "$STAGE"
echo "مجلد التحقق والنسخة الاحتياطية $BACKUP"
rsync -a --chown="$USER_APP:$(id -gn "$USER_APP")" --exclude=.env --exclude='.env.local' --exclude=.git --exclude=node_modules --exclude=.next "$SOURCE/" "$STAGE/"
as_app bash "$STAGE/frontend/vps-install/safe-update/copy-install-config.sh" prepare "$APP" "$STAGE"
stage() { as_app bash -ec 'cd "$1"; shift; exec "$@"' bash "$STAGE" "$@"; }
stage pnpm install --frozen-lockfile
stage pnpm --filter @salfanet/shared-types build
stage pnpm --filter @salfanet/backend exec prisma generate
stage pnpm --filter @salfanet/backend exec prisma validate
for part in backend frontend; do
  stage env DATABASE_URL=mysql://127.0.0.1:1/build pnpm --filter "@salfanet/$part" build
  [ -s "$STAGE/$part/.next/standalone/$part/server.js" ]
  stage bash -ec 'p=$1; out=$p/.next/standalone/$p; mkdir -p "$out/.next";cp -a "$p/.next/static" "$out/.next/"; if [ -d "$p/public" ]; then mkdir -p "$out/public";cp -a "$p/public/." "$out/public/";fi;install -m 600 "$p/.env" "$out/.env"' bash "$part"
done
restart_services() {
  local name
  for name in "${SERVICES[@]}";do as_app pm2 restart "$APP/ecosystem.config.js" --only "$name" --update-env || return 1;done
}
healthy() {
  local version=$1 code
  code=$(curl --noproxy '*' -sS --max-time 4 -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/admin/login) || return 1
  [ "$code" = 200 ] || return 1
  curl --noproxy '*' -fsS --max-time 4 http://127.0.0.1:3001/api/health |
    node -e 'const r=JSON.parse(require("node:fs").readFileSync(0,"utf8"));if(r.status!=="ok"||!r.dbReady||r.version!==process.argv[1])process.exit(1)' "$version" || return 1
  as_app pm2 jlist | node -e 'const ps=JSON.parse(require("node:fs").readFileSync(0,"utf8"));if(!process.argv.slice(1).every(n=>ps.some(p=>p.name===n&&p.pm2_env?.status==="online")))process.exit(1)' "${SERVICES[@]}"
}
wait_health() { local i; for i in {1..30}; do if healthy "$1" 2>/dev/null;then return 0;fi; sleep 2;done;return 1; }
rollback() {
  trap - ERR INT TERM HUP
  set +e
  echo 'تعثر النشر. جارٍ استرجاع ملفات التطبيق السابقة مع الإبقاء على سجلات المحاسبة.' >&2
  if [ -d "$PREVIOUS" ];then
    for name in "${SERVICES[@]}"; do as_app pm2 stop "$name" >/dev/null 2>&1;done
    bash "$LIB/swap-dirs.sh" restore "$APP" "$STAGE" "$PREVIOUS" || exit 1
  fi
  if ! verify_history "$OLD" "$SOURCE"; then
    echo "لم يتطابق سجل الهجرات، أوقفت إعادة التشغيل التلقائية. احتفظ بالبيانات وافحص سجل الاستعادة." >&2
    exit 1
  fi
  if restart_services && wait_health "$OLD" && as_app pm2 save;then
    rm -f "$PRIVATE/v24.journal"
    echo 'عادت خدمات الإصدار السابق. راجع حالة الهجرات قبل إعادة التحديث.' >&2
  else
    echo "تحقق يدويًا من سجل الاستعادة $PRIVATE/v24.journal" >&2
  fi
  exit 1
}
healthy "$OLD"
printf '%s\n' "$OLD" "$STAGE" "$PREVIOUS" "$BACKUP" >"$PRIVATE/v24.journal"
sync -f "$PRIVATE"
trap rollback ERR INT TERM HUP
for name in "${SERVICES[@]}";do as_app pm2 stop "$name";done
# Keep SQL accounting live. Compatible application rollback never overwrites the live DB.
bash "$LIB/db-backup-verify.sh" "$DB" "$BACKUP" "$STATE/restore-$STAMP"
paths=(.env backend/.env frontend/.env ecosystem.config.js)
for path in frontend/public/uploads backend/public/uploads public/uploads data backup backups INSTALLATION_INFO.txt; do
  if [ -e "$APP/$path" ]; then paths+=("$path"); fi
done
tar -C "$APP" -cf "$BACKUP/config.tar" -- "${paths[@]}"
cp "$SOURCE/deploy/migrations-v24.json" "$BACKUP/"
printf 'installed=%s\ntarget=24.0.3\nbackup_completed_utc=%s\n' "$OLD" "$(date -u +%FT%TZ)" > "$BACKUP/recovery-point"
(cd "$BACKUP"; sha256sum config.tar migrations-v24.json recovery-point >config.sha256; sha256sum -c config.sha256; sha256sum -c database.sha256
 mkdir -m 700 verify-files; tar --same-owner -xpf config.tar -C verify-files; tar -C verify-files -df config.tar)
as_app bash "$STAGE/frontend/vps-install/safe-update/copy-install-config.sh" finalize "$APP" "$STAGE"
for path in frontend/public/uploads backend/public/uploads public/uploads data backup backups logs;do
  if [ -d "$APP/$path" ]; then
    as_app mkdir -p "$STAGE/$path"
    as_app rsync -a "$APP/$path/" "$STAGE/$path/"
  fi
done
for part in backend frontend;do
  if [ -d "$STAGE/$part/public/uploads" ]; then
    stage rsync -a "$part/public/uploads/" "$part/.next/standalone/$part/public/uploads/"
  fi
done
verify_history "$OLD" "$STAGE"
stage pnpm --filter @salfanet/backend exec prisma migrate deploy
verify_history complete "$STAGE"
stage pnpm --filter @salfanet/backend exec prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
[ "$(dbquery "SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME='hadramout_radacct_counters'")" = 1 ]
bash "$LIB/swap-dirs.sh" apply "$APP" "$STAGE" "$PREVIOUS"
sync -f /var/www
restart_services
wait_health 24.0.3
as_app pm2 save
trap - ERR INT TERM HUP
rm -f "$PRIVATE/v24.journal"
echo "اكتمل نشر 24.0.3. النسخة السابقة في $PREVIOUS"
