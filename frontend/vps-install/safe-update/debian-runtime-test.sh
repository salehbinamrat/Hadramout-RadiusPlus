#!/bin/bash
# CI-only Debian container. Actual candidate Next.js apps, PM2, MariaDB,
# Nginx and FreeRADIUS. This is not a production installer or full VM upgrade.
set -Eeuo pipefail
umask 077
[ "${GITHUB_ACTIONS:-}" = true ] && [ -f /etc/debian_version ] && [ "$(id -u)" = 0 ] || exit 2
[ ! -d /var/www/salfanet-radius ] && [ "$(ps -p 1 -o comm=)" != systemd ] || exit 2
ROOT=$(pwd -P)
# Checkout sets safe.directory in a temporary HOME that is not retained by the
# container's next step. Trust only this exact CI checkout, never a wildcard.
[ -n "${GITHUB_WORKSPACE:-}" ] && [ "$ROOT" = "$(realpath "$GITHUB_WORKSPACE")" ] && [ -d "$ROOT/.git" ] || exit 2
git config --global --add safe.directory "$ROOT"
tool="$ROOT/frontend/vps-install/safe-update"
source "$tool/http-health.sh"
DIR=$(mktemp -d)
export PM2_HOME="$DIR/pm2"
radius_pid=
cleanup() {
  if [ -S "$PM2_HOME/rpc.sock" ]; then pm2 kill >/dev/null 2>&1 || true;fi
  if [ -f "$DIR/nginx.pid" ]; then nginx -p "$DIR/" -c "$DIR/nginx.conf" -s quit >/dev/null 2>&1 || true;fi
  if [ -n "$radius_pid" ]; then kill "$radius_pid" 2>/dev/null || true;wait "$radius_pid" 2>/dev/null || true;fi
  rm -rf -- "$DIR"
}
trap cleanup EXIT
trap 'echo "Runtime fixture failed at line $LINENO" >&2; if [ -S "$PM2_HOME/rpc.sock" ]; then pm2 list || true;pm2 logs --nostream --lines 15 || true;fi' ERR
target=$(git -C "$ROOT" rev-parse HEAD)
[[ "$target" =~ ^[a-f0-9]{40}$ ]]
mode="${1:-legacy}"
case "$mode" in
  legacy|independent-switch) source "$tool/schema-compat-fixture.sh" ;;
  independent-fresh)
    [ "$target" = "${GITHUB_SHA:?exact CI candidate SHA required}" ]
    git -C "$ROOT" show "$target:backend/prisma/schema.prisma" >"$DIR/candidate-schema.prisma"
    cmp "$DIR/candidate-schema.prisma" "$ROOT/backend/prisma/schema.prisma"
    schema_mode=independent-fresh
    ;;
  *) echo 'Unknown runtime fixture mode' >&2; exit 2 ;;
esac
export NEXTAUTH_SECRET="$(openssl rand -hex 32)"
export CRON_SECRET="$(openssl rand -hex 32)"
export NEXTAUTH_URL=http://127.0.0.1:18080
export NEXT_TELEMETRY_DISABLED=1
export DATABASE_URL=mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime
service mariadb start
mariadb -uroot <<'SQL'
CREATE DATABASE hadramout_runtime;
CREATE USER 'fixture'@'127.0.0.1' IDENTIFIED BY 'fixture';
GRANT ALL PRIVILEGES ON hadramout_runtime.* TO 'fixture'@'127.0.0.1';
SQL
pnpm install --frozen-lockfile
pnpm --filter @salfanet/shared-types build
pnpm --filter @salfanet/backend exec prisma generate
# Only the disposable fixture DB: prove the additive change on the old schema first.
if [ "$schema_mode" = starlink-additive ]; then
  pnpm --filter @salfanet/backend exec prisma db push --schema "$DIR/legacy-schema.prisma" --skip-generate
  mariadb -uroot hadramout_runtime -e "INSERT INTO radcheck (username,attribute,op,value) VALUES ('ci_schema_card','Cleartext-Password',':=','schema-fixture-only')"
  [ "$(mariadb -uroot -N -B hadramout_runtime -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='hadramout_runtime' AND table_name='starlink_terminals'")" = 0 ]
fi
pnpm --filter @salfanet/backend exec prisma db push --skip-generate
if [ "$schema_mode" = starlink-additive ]; then
  [ "$(mariadb -uroot -N -B hadramout_runtime -e "SELECT COUNT(*) FROM radcheck WHERE username='ci_schema_card' AND value='schema-fixture-only'")" = 1 ]
  [ "$(mariadb -uroot -N -B hadramout_runtime -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='hadramout_runtime' AND table_name='starlink_terminals'")" = 1 ]
  echo 'PASS: additive Starlink table created from legacy schema; existing RADIUS row retained.'
fi
pnpm --filter @salfanet/backend exec prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
# Match the worker: use unreachable build database; runtime must connect to fixture.
NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$target" DATABASE_URL=mysql://build:build@127.0.0.1:1/build pnpm --filter @salfanet/backend build
NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$target" DATABASE_URL=mysql://build:build@127.0.0.1:1/build pnpm --filter @salfanet/frontend build
for part in backend frontend; do
  out="$ROOT/$part/.next/standalone/$part"
  [ -f "$out/server.js" ]
  if [ -d "$ROOT/$part/public" ]; then mkdir -p "$out/public";cp -a "$ROOT/$part/public/." "$out/public/";fi
  mkdir -p "$out/.next"
  cp -a "$ROOT/$part/.next/static" "$out/.next/"
done
# The build SHA must come from the candidate build, not a supplied runtime value.
unset NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT
export UPLOAD_DIR="$DIR/uploads"
mkdir "$UPLOAD_DIR"
PORT=3001 HOSTNAME=127.0.0.1 pm2 start "$ROOT/backend/.next/standalone/backend/server.js" --name hadramout-fixture-backend --cwd "$ROOT/backend/.next/standalone/backend"
PORT=3000 HOSTNAME=127.0.0.1 pm2 start "$ROOT/frontend/.next/standalone/frontend/server.js" --name hadramout-fixture-frontend --cwd "$ROOT/frontend/.next/standalone/frontend"
cat >"$DIR/nginx.conf" <<EOF
pid $DIR/nginx.pid;
error_log $DIR/nginx.log;
events {}
http {
  access_log off;
  server {
    listen 127.0.0.1:18080;
    include "$ROOT/deploy/nginx/uploads.inc";
    location /api/auth/ { proxy_pass http://127.0.0.1:3000; }
    location /api/ { proxy_pass http://127.0.0.1:3001; }
    location / { proxy_pass http://127.0.0.1:3000; }
  }
}
EOF
nginx -p "$DIR/" -c "$DIR/nginx.conf" -t
nginx -p "$DIR/" -c "$DIR/nginx.conf"
origin=http://127.0.0.1:18080
frontend_commit() {
  curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:3000/api/hadramout-health |
    node -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{try{if(JSON.parse(s).commit!==process.argv[1])process.exit(1)}catch{process.exit(1)}})' "$target"
}
wait_healthy() {
  for i in $(seq 1 60); do
    if verify_proxy_health "$target" "$origin" && frontend_commit; then return 0;fi
    sleep 2
  done
  return 1
}
wait_healthy
pm2 jlist | node -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{const p=JSON.parse(s);for(const n of ["hadramout-fixture-backend","hadramout-fixture-frontend"])if(!p.some(x=>x.name===n&&x.pm2_env.status==="online"))process.exit(1)})'
# Exercise actual production API route through Nginx: unauthenticated reads and writes must be denied.
route="$origin/api/admin/system/changelog"
[ "$(curl --noproxy '*' -sS --max-time 10 -o /dev/null -w '%{http_code}' "$route?action=status")" = 401 ]
[ "$(curl --noproxy '*' -sS --max-time 10 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"action":"update"}' "$route")" = 401 ]
# Real authenticated authorization using synthetic DB users and short-lived signed fixture sessions.
node "$ROOT/backend/tests/server-update-auth-fixture.mjs" "$origin"
node "$ROOT/backend/tests/attachment-proxy-runtime-fixture.mjs" "$origin"
node "$ROOT/backend/tests/session-export-runtime-fixture.mjs" "$origin"
node "$ROOT/backend/tests/voucher-list-runtime-fixture.mjs" "$origin"
node "$ROOT/backend/tests/radius-duration-runtime-fixture.mjs"
# Actual DB outage must make the real health API fail closed, then recover.
service mariadb stop
failed=false
for i in $(seq 1 20); do
  code=$(curl --noproxy '*' -sS --max-time 10 -o /dev/null -w '%{http_code}' "$origin/api/health" || true)
  if [ "$code" = 503 ]; then failed=true;break;fi
  sleep 2
done
[ "$failed" = true ]
if verify_proxy_health "$target" "$origin"; then exit 1;fi
service mariadb start
wait_healthy
# Actual FreeRADIUS PAP request with CI-only test account; no live NAS or subscriber.
printf '\nhadramout_ci Cleartext-Password := "fixture-radius-only"\n' >> /etc/freeradius/3.0/mods-config/files/authorize
freeradius -XC >"$DIR/radius-check.log" 2>&1
freeradius -f >"$DIR/radius.log" 2>&1 &
radius_pid=$!
accepted=false
for i in $(seq 1 15); do
  result=$(timeout 5 radtest -t pap hadramout_ci fixture-radius-only 127.0.0.1 0 testing123 2>&1 || true)
  if grep -q 'Access-Accept' <<<"$result"; then accepted=true;break;fi
  kill -0 "$radius_pid"
  sleep 1
done
[ "$accepted" = true ] || { cat "$DIR/radius-check.log" "$DIR/radius.log";exit 1; }
result=$(timeout 5 radtest -t pap hadramout_ci incorrect-fixture-password 127.0.0.1 0 testing123 2>&1 || true)
grep -q 'Access-Reject' <<<"$result"
echo 'PASS: actual candidate standalone builds, PM2 front/back, Nginx, MariaDB outage/recovery, API auth, and isolated FreeRADIUS accept/reject. Not a full Debian VM upgrade.'
# The historical upgrade remains mandatory in the separate legacy job.
if [ "$mode" = legacy ] || [ "$mode" = independent-switch ]; then
  source "$tool/legacy-switch-test.sh"
else
  echo 'PASS: independent fresh runtime only; no historical upgrade or production approval.'
fi
