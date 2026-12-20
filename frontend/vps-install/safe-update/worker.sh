#!/bin/bash
# Stable, root-owned supervisor. Never execute release code as root.
set -Eeuo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
umask 077
exec >/dev/null 2>&1
STATE=/var/lib/hadramout-update
PRIVATE=$STATE/private
LIB=/usr/local/lib/hadramout-update
APP=/var/www/salfanet-radius
PARENT=/var/www
[ "$(id -u)" = 0 ] || exit 1
APP_USER=$(cat /etc/hadramout-update/app-user)
[[ "$APP_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] && [ "$APP_USER" != root ] || exit 1
APP_HOME=$(getent passwd "$APP_USER" | cut -d: -f6)
[ -d "$APP_HOME" ] || exit 1
as_app() {
  runuser -u "$APP_USER" -- env -i HOME="$APP_HOME" USER="$APP_USER" LOGNAME="$APP_USER" \
    PATH="$PATH" LANG=C.UTF-8 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 GIT_TERMINAL_PROMPT=0 \
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ALLOW_PROTOCOL=https:file "$@"
}
# All process management targets the existing app user's daemon.
pm() { as_app pm2 "$@"; }
SERVICES=(salfanet-frontend salfanet-backend salfanet-cron salfanet-wa)
stop_services() { for name in "$@"; do pm stop "$name" || return 1; done; }
start_services() {
  for name in "$@"; do pm restart "$APP/ecosystem.config.js" --only "$name" --update-env || return 1; done
}
all_online() {
  pm jlist | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{const p=JSON.parse(s);if(!process.argv.slice(1).every(n=>p.some(x=>x.name===n&&x.pm2_env?.status==="online")))process.exit(1)}catch{process.exit(1)}})' "$@"
}
# Avoid sourcing any environment file. Only the root-owned request is parsed.
if ! mapfile -t req <"$PRIVATE/request" 2>/dev/null; then
  [ ! -e "$PRIVATE/swap.journal" ] || exit 1
  exit 0
fi
TARGET=${req[0]:-}
DIGEST=${req[1]:-}
OP=${req[2]:-}
[[ -z "$OP" || "$OP" =~ ^[a-f0-9]{32}$ ]] || exit 1
source "$LIB/verify-deployment.sh"
[[ "$TARGET" =~ ^[a-f0-9]{40}$ && "$DIGEST" =~ ^[a-f0-9]{64}$ ]] || exit 1
exec 8>"$PRIVATE/worker.lock"
flock -n 8 || exit 1
[ ! -f "$PRIVATE/v24.journal" ] || exit 1
if [ "${1:-}" != --recover ] && [ -e "$PRIVATE/expansion.pending" ]; then exit 1; fi
STEP=preflight
LOCAL=
STARTED=$(date +%s)
status() {
  local phase=$1 step=$2 error=$3 new=$4 tmp
  tmp=$(mktemp "$STATE/.status.XXXXXX")
  printf '{"phase":"%s","step":"%s","targetCommit":"%s","localCommit":"%s","errorCode":"%s","newCommit":"%s","startedAt":%s,"finishedAt":%s}\n' \
    "$phase" "$step" "$TARGET" "$LOCAL" "$error" "$new" "$STARTED" "$(date +%s)" >"$tmp"
  if [ -n "$OP" ]; then sed -i 's/^{/{"operationId":"'"$OP"'",/' "$tmp"; fi
  chmod 644 "$tmp"
  mv -T "$tmp" "$STATE/status.json"
  if [ "$phase" != running ] && [ -n "$OP" ]; then
    node --experimental-strip-types --no-warnings "$LIB/journal.mjs" finish "$OP" || return 1
  fi
  sync -f "$STATE"
}
step() { STEP=$1;status running "$STEP" "" ""; }
source "$LIB/http-health.sh"
health() {
  local expected=$1
  for i in $(seq 1 45); do
    if [ "$(curl --noproxy '*' --silent --fail --max-time 3 --output /dev/null --write-out '%{http_code}' http://127.0.0.1:3000/admin/login)" = 200 ] &&
       curl --noproxy '*' --silent --fail --max-time 3 http://127.0.0.1:3001/api/health |
       node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{let v=JSON.parse(s);let e=process.argv[1];if(v.status!=="ok"||v.dbReady!==true||(e&&v.commit!==e))process.exit(1)}catch{process.exit(1)}})' "$expected" &&
       all_online "${SERVICES[@]}" &&
       systemctl is-active --quiet nginx &&
       nginx -t >/dev/null 2>&1 &&
       verify_proxy_health "$expected" http://127.0.0.1 &&
       systemctl is-active --quiet freeradius &&
       [ "$(timeout 3 redis-cli -h 127.0.0.1 ping)" = PONG ] &&
       mariadb --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot --execute='SELECT 1' >/dev/null; then
      if [ -z "$expected" ] || curl --noproxy '*' --silent --fail --max-time 3 http://127.0.0.1:3000/api/hadramout-health |
        node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{if(JSON.parse(s).commit!==process.argv[1])process.exit(1)}catch{process.exit(1)}})' "$expected"; then
        freeradius -XC >/dev/null 2>&1 && return 0
      fi
    fi
    sleep 2
  done
  return 1
}
source "$LIB/verify-recovery.sh"
recover() {
  local boot=$1
  case "$boot" in boot|runtime|verify-boot) ;; *) return 2;; esac
  if [ ! -f "$PRIVATE/swap.journal" ]; then
    if [ -f "$STATE/status.json" ] && grep -q '"phase":"running"' "$STATE/status.json"; then
      status error preflight interrupted ""
    fi
    return 0
  fi
  mapfile -t j <"$PRIVATE/swap.journal"
  LOCAL=${j[0]:-}
  stage=${j[1]:-}
  previous=${j[2]:-}
  [[ "$LOCAL" =~ ^[a-f0-9]{40}$ ]] &&
    [[ "$stage" =~ ^/var/www/\.hadramout-stage-[a-f0-9]{40}-[0-9]+$ ]] &&
    [[ "$previous" =~ ^/var/www/\.hadramout-previous-[a-f0-9]{40}-[0-9]+$ ]] || { status error rollback rollback "";return 1; }
  if [ -f "$STATE/status.json" ] && grep -q '"phase":"done"' "$STATE/status.json" &&
     grep -q "\"newCommit\":\"$TARGET\"" "$STATE/status.json" &&
     [ "$(as_app git -C "$APP" rev-parse HEAD)" = "$TARGET" ]; then
    rm -f "$PRIVATE/swap.journal";sync -f "$PRIVATE";return 0
  fi
  if [ "$boot" = verify-boot ]; then
    finish_recovery
    return $?
  fi
  status running rollback "" ""
  if [ "$boot" != boot ]; then
    if ! stop_services "${SERVICES[@]}"; then status error rollback rollback "";return 1;fi
  fi
  if ! bash "$LIB/swap-dirs.sh" restore "$APP" "$stage" "$previous"; then status error rollback rollback "";return 1;fi
  if ! sync -f "$PARENT" || ! verify_restored_head; then status error rollback rollback "";return 1;fi
  if [ "$boot" = boot ]; then
    # PM2 is ordered after this unit. Keep the journal and wait for the post-PM2 verifier.
    return 0
  fi
  if ! start_services "${SERVICES[@]}"; then status error rollback rollback "";return 1;fi
  finish_recovery
}
if [ "$#" -gt 0 ]; then
  if [ "$1" = --recover ]; then recover "${2:-runtime}";exit $?;fi
  exit 2
fi
fail() {
  local rc=$?
  trap - ERR
  if [ "$BASHPID" != "$$" ]; then exit "$rc";fi
  if [ -f "$PRIVATE/swap.journal" ]; then recover runtime || true
  else status error "$STEP" "$STEP" "";fi
  exit "$rc"
}
trap fail ERR
step preflight
[ -d "$APP/.git" ] && [ ! -L "$APP" ] && [ "$(stat -c %U "$APP")" = "$APP_USER" ] && [ -f "$APP/ecosystem.config.js" ] && [ -f "$APP/.env" ] || false
[ "$(stat -c %u "$PARENT")" = 0 ]
if as_app test -w "$PARENT"; then false;fi
for cmd in git node pnpm pm2 mariadb mariadb-dump mariadb-install-db mariadbd mariadb-check curl rsync tar sha256sum freeradius nginx redis-cli timeout; do command -v "$cmd" >/dev/null;done
[ "$(node -p 'Number(process.versions.node.split(".")[0])')" -ge 22 ]
as_app bash "$LIB/check-install-tree.sh" "$APP"
LOCAL=$(as_app git -C "$APP" rev-parse HEAD)
[[ "$LOCAL" =~ ^[a-f0-9]{40}$ ]] && [ "$LOCAL" != "$TARGET" ] || false
as_app bash "$LIB/check-origin.sh" "$APP"
# Unsupported layouts fail closed. Preserve existing .env, ecosystem, and known persistent paths.
DB=$(as_app node -e 'const fs=require("node:fs"),u=require("node:util");const e=u.parseEnv(fs.readFileSync(process.argv[1],"utf8"));const d=new URL(e.DATABASE_URL);if(d.protocol!=="mysql:"||!["localhost","127.0.0.1"].includes(d.hostname)||!["","3306"].includes(d.port)||d.searchParams.has("socket")||!/^\/[A-Za-z0-9_]+$/.test(d.pathname))process.exit(1);if(e.UPLOAD_DIR&&e.UPLOAD_DIR!=="/var/data/salfanet/uploads")process.exit(1);process.stdout.write(d.pathname.slice(1))' "$APP/.env")
[[ "$DB" =~ ^[A-Za-z0-9_]+$ ]]
for part in backend frontend; do
  [ -f "$APP/$part/.env" ]
  as_app cmp -s "$APP/.env" "$APP/$part/.env"
done
# Updates with mutable local upload stores require a migration plan; only shared external stores are supported.
for path in frontend/public/uploads backend/public/uploads public/uploads data; do
  if [ -d "$APP/$path" ] && [ "$(as_app find "$APP/$path" -mindepth 1 -print -quit)" != "" ]; then false;fi
done
# Require the standard deployment, including all four PM2 processes.
all_online "${SERVICES[@]}"
systemctl is-active --quiet freeradius
health ""
db_kb=$(mariadb --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot -N -B --execute="SELECT COALESCE(CEIL(SUM(data_length+index_length)/1024),0) FROM information_schema.tables WHERE table_schema='$DB'")
[[ "$db_kb" =~ ^[0-9]+$ ]]
app_kb=$(du -sk "$APP" | cut -f1)
data_kb=0
if [ -d /var/data/salfanet ]; then data_kb=$(du -sk /var/data/salfanet | cut -f1);fi
need=$((app_kb * 2 + data_kb * 3 + db_kb * 5 + 4194304))
free=$(df -Pk "$PARENT" | awk 'NR==2{print $4}')
backup_free=$(df -Pk "$STATE" | awk 'NR==2{print $4}')
[ "$free" -ge "$need" ] && [ "$backup_free" -ge "$need" ] || false
# Refuse untracked local custom source/config that is not explicitly preserved.
as_app git -C "$APP" ls-files --others --exclude-standard -z |
  node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{if(s.split("\0").filter(Boolean).some(p=>!(/^(ecosystem\.config\.js|INSTALLATION_INFO\.txt|VERSION|\.env)$/.test(p)||/^(backend|frontend|public)\/public\/uploads\//.test(p)||/^(public\/uploads|data|logs|backup|backups)\//.test(p))))process.exit(1)})'
step verify
approved=$(node --experimental-strip-types --no-warnings "$LIB/verify-approval.mjs" "$TARGET" "$DIGEST")
read -r tree bytes from_version to_version policy restore_source <<<"$approved"
case "$policy" in
  unchanged) verify_history "$APP" ;;
  airmax-24-to-25) [ "$restore_source" = "-" ] ;;
  *) false ;;
esac
[[ "$bytes" =~ ^[1-9][0-9]{0,8}$ ]] || false
verify_identity "$APP" "$from_version"
[[ "$tree" =~ ^[a-f0-9]{40}$ ]]
stamp=$(date +%s)
STAGE="$PARENT/.hadramout-stage-$TARGET-$stamp"
PREVIOUS="$PARENT/.hadramout-previous-$LOCAL-$stamp"
BACKUP="$PRIVATE/backup-$LOCAL-$stamp"
[ ! -e "$STAGE" ] && [ ! -e "$PREVIOUS" ] && [ ! -e "$BACKUP" ] || false
mkdir "$STAGE"
chown "$APP_USER" "$STAGE"
step download
# Limit each downloaded pack and the duration of the isolated clone.
as_app timeout 600 bash -c 'ulimit -f 524288; exec git "$@"' bash -c http.followRedirects=false -c fetch.fsckObjects=true clone --no-checkout --single-branch --branch main https://github.com/salehbinamrat/Hadramout-RadiusPlus.git "$STAGE"
as_app git -C "$STAGE" fsck --full --strict
as_app git -C "$STAGE" merge-base --is-ancestor "$TARGET" refs/remotes/origin/main
as_app git -C "$STAGE" merge-base --is-ancestor "$LOCAL" "$TARGET"
[ "$(as_app git -C "$STAGE" rev-parse "$TARGET^{tree}")" = "$tree" ]
as_app git -C "$STAGE" ls-tree -rz "$TARGET" | node --experimental-strip-types --no-warnings "$LIB/verify-approval.mjs" --tree
as_app git -C "$STAGE" archive --format=tar "$TARGET" |
  node -e 'let n=0;const hash=require("node:crypto").createHash("sha256");
  process.stdin.on("data",b=>{n+=b.length;if(n>Number(process.argv[1]))process.exit(1);hash.update(b)});
  process.stdin.on("end",()=>{if(n!==Number(process.argv[1])||hash.digest("hex")!==process.argv[2])process.exit(1)})' "$bytes" "$DIGEST"
# A separate signature policy admits only the pinned additive transition.
transition() {
  as_app bash -ec 'cd "$1"; shift; exec node --experimental-strip-types --no-warnings "$@"' bash \
    "$STAGE" "$LIB/verify-approval.mjs" --transition "$LOCAL" "$TARGET" "$policy" "$restore_source"
}
if [ "$policy" = airmax-24-to-25 ]; then
  transition
else
as_app git -C "$STAGE" diff --quiet "$LOCAL" "$TARGET" -- backend/prisma frontend/prisma deploy/freeradius backend/freeradius-config deploy/migrations-v24.json deploy/check-migration-history.mjs frontend/vps-install/safe-update backend/src/server/server-update-policy.ts
  if [ "$restore_source" != "-" ]; then transition; fi
fi
as_app git -C "$STAGE" -c core.hooksPath=/dev/null checkout --detach "$TARGET"
verify_identity "$STAGE" "$to_version"
as_app bash "$LIB/copy-install-config.sh" prepare "$APP" "$STAGE"
step stage
as_app bash -c 'cd "$1" && pnpm install --frozen-lockfile && pnpm --filter @salfanet/shared-types build && pnpm --filter @salfanet/backend exec prisma generate' bash "$STAGE"
step migration
schema_matches() {
  as_app bash -ec 'cd "$1/backend"; pnpm exec prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code' bash "$1"
}
expand=0
if [ "$policy" = airmax-24-to-25 ]; then
  # After a failed switch, an intact expansion may already be present.
  # A partial migration must fail both checks. Never resolve or undo it here.
  if verify_history "$STAGE" login; then
    schema_matches "$APP"
    expand=1
  else
    verify_history "$STAGE"
    schema_matches "$STAGE"
  fi
else
  verify_history "$STAGE"
  schema_matches "$STAGE"
fi
step stage
as_app env NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$TARGET" NEXT_TELEMETRY_DISABLED=1 DATABASE_URL=mysql://build:build@127.0.0.1:1/build \
  bash -c 'cd "$1" && pnpm --filter @salfanet/backend build && pnpm --filter @salfanet/frontend build' bash "$STAGE"
for part in backend frontend; do
  [ -f "$STAGE/$part/.next/standalone/$part/server.js" ]
  as_app bash -e -c 'cd "$1"; out="$2/.next/standalone/$2"; if [ -d "$2/public" ]; then mkdir -p "$out/public";cp -a "$2/public/." "$out/public/";fi;mkdir -p "$out/.next";cp -a "$2/.next/static" "$out/.next/"' bash "$STAGE" "$part"
done
# Stop mutable application writers under a durable journal before the coordinated backup.
# FreeRADIUS SQL keeps accounting against the same schema; the rollback never restores a stale dump.
step backup
tmp=$(mktemp "$PRIVATE/journal.XXXXXX")
printf '%s\n%s\n%s\n' "$LOCAL" "$STAGE" "$PREVIOUS" >"$tmp"
mv -T "$tmp" "$PRIVATE/swap.journal"
sync -f "$PRIVATE"
stop_services "${SERVICES[@]}"
mkdir -m 700 "$BACKUP"
if [ "$expand" = 1 ]; then
  as_app cat "$STAGE/backend/prisma/migrations/20261220013000_airmax_monitoring/migration.sql" >"$BACKUP/airmax.sql"
fi
bash "$LIB/db-backup-verify.sh" "$DB" "$BACKUP" "$STATE/restore-$stamp"
printf 'installed=%s\ntarget=%s\nversion=%s\noperation=%s\nbackup_completed_utc=%s\n' "$LOCAL" "$TARGET" "$from_version" "$OP" "$(date -u +%FT%TZ)" >"$BACKUP/recovery-point"
cp "$LIB/migrations-v24.json" "$BACKUP/"
# Preserve external service configuration and persistent data, not just the Git tree.
paths=(var/www/salfanet-radius/.env var/www/salfanet-radius/ecosystem.config.js)
for path in var/www/salfanet-radius/INSTALLATION_INFO.txt var/www/salfanet-radius/backend/.env var/www/salfanet-radius/frontend/.env \
  var/www/salfanet-radius/frontend/public/uploads var/www/salfanet-radius/backend/public/uploads \
  var/www/salfanet-radius/public/uploads var/www/salfanet-radius/data var/www/salfanet-radius/backup var/www/salfanet-radius/backups \
  var/data/salfanet etc/freeradius etc/nginx etc/salfanet etc/wireguard etc/vpn; do
  if [ -e "/$path" ]; then paths+=("$path");fi
done
tar -C / -cf "$BACKUP/files.tar" -- "${paths[@]}"
(cd "$BACKUP" && sha256sum files.tar > files.sha256 && sha256sum -c files.sha256 >/dev/null)
mkdir "$BACKUP/verify-files"
tar --same-owner -xpf "$BACKUP/files.tar" -C "$BACKUP/verify-files"
tar -C "$BACKUP/verify-files" -df "$BACKUP/files.tar"
(cd "$BACKUP"; sha256sum recovery-point migrations-v24.json >metadata.sha256; sha256sum -c metadata.sha256)
[ -s "$BACKUP/verify-files/var/www/salfanet-radius/.env" ]
rm -rf -- "$BACKUP/verify-files"
# Recheck approval and local state before switching; never accept a different target.
[ "$(node --experimental-strip-types --no-warnings "$LIB/verify-approval.mjs" "$TARGET" "$DIGEST")" = "$approved" ]
[ "$(as_app git -C "$APP" rev-parse HEAD)" = "$LOCAL" ]
as_app bash "$LIB/check-install-tree.sh" "$APP"
as_app bash "$LIB/copy-install-config.sh" verify "$APP" "$STAGE"
if [ "$expand" = 1 ]; then
  step migration
  transition
  as_app bash "$LIB/check-install-tree.sh" "$STAGE"
  verify_history "$STAGE" login
  schema_matches "$APP"
  # Only after a verified restore rehearsal. Keep MariaDB and RADIUS online.
  printf '%s\n' "$TARGET" >"$PRIVATE/expansion.pending"
  sync -f "$PRIVATE"
  as_app bash -ec 'cd "$1/backend"; pnpm exec prisma migrate deploy --schema prisma/schema.prisma' bash "$STAGE"
  verify_history "$STAGE"
  schema_matches "$STAGE"
  mv -T "$PRIVATE/expansion.pending" "$BACKUP/expansion.verified"
  sync -f "$PRIVATE"
  [ "$(node --experimental-strip-types --no-warnings "$LIB/verify-approval.mjs" "$TARGET" "$DIGEST")" = "$approved" ]
fi
step switch
verify_history "$STAGE"
verify_identity "$STAGE" "$to_version"
as_app bash "$LIB/check-install-tree.sh" "$STAGE"
# Preserve the installer record privately, and reject any config change since staging.
as_app bash "$LIB/copy-install-config.sh" finalize "$APP" "$STAGE"
# Copy known mutable local files after stopping writers; external data remains in place.
for path in frontend/public/uploads backend/public/uploads public/uploads data backup backups logs; do
  if [ -d "$APP/$path" ]; then as_app mkdir -p "$STAGE/$path";as_app rsync -a "$APP/$path/" "$STAGE/$path/";fi
done
for part in backend frontend; do
  if [ -d "$STAGE/$part/public/uploads" ]; then as_app mkdir -p "$STAGE/$part/.next/standalone/$part/public/uploads";as_app rsync -a "$STAGE/$part/public/uploads/" "$STAGE/$part/.next/standalone/$part/public/uploads/";fi
done
bash "$LIB/swap-dirs.sh" apply "$APP" "$STAGE" "$PREVIOUS"
sync -f "$PARENT"
start_services "${SERVICES[@]}"
step health
health "$TARGET"
verify_history "$APP"
verify_identity "$APP" "$to_version"
pm save
# Never restore an old database on failure. The additive tables are backward compatible.
# Keep previous directory and verified backups. Success is published only after health.
status done complete "" "$TARGET"
rm -f "$PRIVATE/swap.journal"
sync -f "$PRIVATE"
