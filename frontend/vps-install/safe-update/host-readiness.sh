#!/bin/bash
# Read-only readiness inspection. It never installs, updates, restarts, or prints .env.
# Use a reviewed checkout; this is a diagnostic, not approval to update.
set -uo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
export LC_ALL=C
umask 077
failures=0
report() { printf '%s=%s\n' "$1" "$2"; }
check() {
  local key=$1;shift
  if "$@" >/dev/null 2>&1; then report "$key" PASS
  else report "$key" HOLD;failures=$((failures+1));fi
}
hold() { report "$1" HOLD;failures=$((failures+1)); }
# The functions below are called with fixed paths by main; fixture tests source them.
layout_ok() {
  local app=$1
  [ -d "$app/.git" ] && [ ! -L "$app" ] &&
  [ -f "$app/.env" ] && [ ! -L "$app/.env" ] &&
  [ -f "$app/ecosystem.config.js" ] && [ ! -L "$app/ecosystem.config.js" ] || return 1
  local part p dir
  for part in backend frontend; do
    [ -d "$app/$part" ] && [ ! -L "$app/$part" ] &&
    [ -f "$app/$part/.env" ] && cmp -s "$app/.env" "$app/$part/.env" || return 1
  done
  for dir in "$app" "$app/backend" "$app/frontend"; do
    for p in "$dir"/.env.*; do
      [ -e "$p" ] || [ -L "$p" ] || continue
      case "${p##*/}" in .env.example|.env.production.example) ;; *) return 1;; esac
    done
  done
  for p in frontend/public/uploads backend/public/uploads public/uploads data; do
    if [ -d "$app/$p" ]; then
      local first
      first=$(find "$app/$p" -mindepth 1 -print -quit) || return 1
      [ -z "$first" ] || return 1
    fi
  done
}
# Never print the expanded site configuration. This detects legacy aliases,
# not arbitrary custom access policies, which still need operator review.
no_static_uploads() {
  nginx -T 2>/dev/null | awk '
    { sub(/#.*/, "") }
    /(^|[;{])[[:space:]]*(alias|root)[[:space:]]+[^;]*\/var\/data\/salfanet\/uploads(\/|;|[[:space:]])/ { exposed=1 }
    /location[[:space:]]+([~^*]+[[:space:]]+)?\/uploads\/[[:space:]]*\{/ { upload=1 }
    upload && /(^|[;{])[[:space:]]*(alias|root)[[:space:]]/ { exposed=1 }
    /}/ { upload=0 }
    END { exit exposed ? 1 : 0 }
  '
}
disk_required_kb() {
  [[ "$1" =~ ^[0-9]+$ && "$2" =~ ^[0-9]+$ && "$3" =~ ^[0-9]+$ ]] || return 1
  printf '%s\n' "$((10#$1 * 2 + 10#$2 * 3 + 10#$3 * 5 + 4194304))"
}
as_app() {
  runuser -u "$app_user" -- env -i HOME="$app_home" USER="$app_user" LOGNAME="$app_user" \
    PATH="$PATH" LANG=C.UTF-8 GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 \
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ALLOW_PROTOCOL=https:file "$@"
}
main() {
  local app=/var/www/salfanet-radius parent=/var/www state=/var/lib/hadramout-update
  local dir app_user app_home sha db app_kb data_kb db_kb need free backup_free cmd service
  [ "$(id -u)" = 0 ] && [ "$#" = 0 ] || { echo 'Run the reviewed diagnostic as root without arguments.' >&2;return 2; }
  dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P) || return 2
  report REPORT_VERSION 2
  check DEBIAN test -f /etc/debian_version
  check SYSTEMD test "$(ps -p 1 -o comm=)" = systemd
  for cmd in sudo visudo git node pnpm pm2 mariadb mariadb-dump mariadb-install-db mariadbd mariadb-check curl rsync tar sha256sum freeradius nginx flock; do
    check "COMMAND_${cmd//-/_}" command -v "$cmd"
  done
  check NODE_VERSION bash -c '[ "$(node -p "Number(process.versions.node.split(\".\")[0])")" -ge 22 ]'
  check INSTALL_LAYOUT layout_ok "$app"
  if [ ! -d "$app" ] || [ -L "$app" ]; then report RESULT HOLD;return 1;fi
  app_user=$(stat -c %U "$app") || { report RESULT HOLD;return 1; }
  if [[ ! "$app_user" =~ ^[a-z_][a-z0-9_-]*$ ]] || [ "$app_user" = root ]; then
    hold NONROOT_APP_USER;report RESULT HOLD;return 1
  fi
  report NONROOT_APP_USER PASS
  app_home=$(getent passwd "$app_user" | cut -d: -f6)
  if [ ! -d "$app_home" ]; then hold APP_HOME;report RESULT HOLD;return 1;fi
  report APP_HOME PASS
  # Check tools in the actual account PATH, not only root. No build or install.
  for cmd in node pnpm pm2 gcc g++ make python3;do
    check "APP_COMMAND_${cmd//+/_}" as_app bash -c 'command -v "$1"' bash "$cmd"
  done
  # Do not expose paths or credentials. Report only numeric runtime versions.
  local app_node app_pnpm
  app_node=$(as_app node --version 2>/dev/null) || app_node=
  app_pnpm=$(as_app pnpm --version 2>/dev/null) || app_pnpm=
  if [[ "$app_node" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]];then report APP_NODE_VERSION "$app_node";else hold APP_NODE_VERSION;fi
  if [[ "$app_pnpm" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]];then report APP_PNPM_VERSION "$app_pnpm";else hold APP_PNPM_VERSION;fi
  check PARENT_ROOT test "$(stat -c %u "$parent")" = 0
  if as_app test -w "$parent"; then hold PARENT_NOT_WRITABLE;else report PARENT_NOT_WRITABLE PASS;fi
  # Git runs without root or index refresh. Never fetch or print origin URLs.
  check APPROVED_ORIGIN as_app bash -s -- "$app" <"$dir/check-origin.sh"
  check CLEAN_SOURCE as_app bash -s -- "$app" <"$dir/check-install-tree.sh"
  sha=$(as_app git -C "$app" rev-parse HEAD 2>/dev/null) || sha=
  if [[ "$sha" =~ ^[a-f0-9]{40}$ ]];then report INSTALLED_COMMIT "$sha";else hold INSTALLED_COMMIT;fi
  check PM2_UNIT systemctl is-active --quiet "pm2-$app_user.service"
  for service in mariadb nginx freeradius; do check "SERVICE_$service" systemctl is-active --quiet "$service";done
  check NGINX_CONFIG nginx -t
  check NO_STATIC_UPLOADS no_static_uploads
  check RADIUS_CONFIG freeradius -XC
  # Health helper performs bounded loopback reads, never follows redirects.
  if source "$dir/http-health.sh";then
    check HTTP_PROXY verify_proxy_health "" http://127.0.0.1
  else hold HTTP_PROXY;fi
  check DATABASE_SOCKET mariadb --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot --execute='SELECT 1'
  # Same database/UPLOAD_DIR restrictions as worker. Print neither URL nor DB name.
  db=$(as_app node -e 'const fs=require("node:fs"),u=require("node:util");const e=u.parseEnv(fs.readFileSync(process.argv[1],"utf8"));const d=new URL(e.DATABASE_URL);if(d.protocol!=="mysql:"||!["localhost","127.0.0.1"].includes(d.hostname)||!["","3306"].includes(d.port)||d.searchParams.has("socket")||!/^\/[A-Za-z0-9_]+$/.test(d.pathname))process.exit(1);if(e.UPLOAD_DIR&&e.UPLOAD_DIR!=="/var/data/salfanet/uploads")process.exit(1);process.stdout.write(d.pathname.slice(1))' "$app/.env" 2>/dev/null) || db=
  if [[ "$db" =~ ^[A-Za-z0-9_]+$ ]];then
    report DATABASE_LAYOUT PASS
    db_kb=$(mariadb --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot -N -B --execute="SELECT COALESCE(CEIL(SUM(data_length+index_length)/1024),0) FROM information_schema.tables WHERE table_schema='$db'" 2>/dev/null) || db_kb=
    app_kb=$(du -sk "$app" 2>/dev/null | cut -f1) || app_kb=
    data_kb=0
    if [ -d /var/data/salfanet ];then data_kb=$(du -sk /var/data/salfanet 2>/dev/null | cut -f1) || data_kb=;fi
    need=$(disk_required_kb "$app_kb" "$data_kb" "$db_kb") || need=
    free=$(df -Pk "$parent" 2>/dev/null | awk 'NR==2{print $4}')
    if [ -d "$state" ];then backup_free=$(df -Pk "$state" 2>/dev/null | awk 'NR==2{print $4}');else backup_free=$(df -Pk /var/lib 2>/dev/null | awk 'NR==2{print $4}');fi
    if [[ "$need" =~ ^[0-9]+$ && "$free" =~ ^[0-9]+$ && "$backup_free" =~ ^[0-9]+$ ]];then
      report REQUIRED_KB "$need";report APP_FREE_KB "$free";report BACKUP_FREE_KB "$backup_free"
      if [ "$free" -ge "$need" ] && [ "$backup_free" -ge "$need" ];then report DISK_SPACE PASS;else hold DISK_SPACE;fi
    else hold DISK_SPACE;fi
  else hold DATABASE_LAYOUT;hold DISK_SPACE;fi
  if [ -e "$state/private/swap.journal" ];then hold RECOVERY_PENDING;else report RECOVERY_PENDING PASS;fi
  if [ -f "$state/status.json" ] && grep -Eq '"phase"[[:space:]]*:[[:space:]]*"running"' "$state/status.json";then hold UPDATE_IDLE;else report UPDATE_IDLE PASS;fi
  if [ -f /tmp/salfanet-update/status.json ] && grep -Eq '"phase"[[:space:]]*:[[:space:]]*"running"' /tmp/salfanet-update/status.json;then hold LEGACY_UPDATE_IDLE;else report LEGACY_UPDATE_IDLE PASS;fi
  if [ "$failures" -eq 0 ];then report RESULT PRECHECK_ONLY;return 0;else report RESULT HOLD;return 1;fi
}
if [ "${BASH_SOURCE[0]}" = "$0" ];then main "$@";fi
