# Sourced only after the Debian runtime fixture has passed.
# This is a real artifact-switch rehearsal, NOT the privileged production worker.
# Deliberately no server-approved release, no systemd reboot, no real subscriber data.
[ "${GITHUB_ACTIONS:-}" = true ] && [ -f /etc/debian_version ] && [ "$(id -u)" = 0 ] || exit 2
[ -n "${DIR:-}" ] && [ -n "${target:-}" ] && [ -n "${tool:-}" ] && [ -n "${origin:-}" ] || exit 2
[ "$(ps -p 1 -o comm=)" != systemd ] && [ ! -e /var/www/salfanet-radius ] || exit 2
# Recheck exact allowlisted compatibility; never relax the production worker.
source "$tool/schema-compat-fixture.sh"
legacy="$DIR/legacy-source"
app="$DIR/switch-app"
stage="$DIR/switch-stage"
previous="$DIR/switch-previous"
mkdir "$legacy" "$app" "$stage"
git -C "$ROOT" archive "$baseline" | tar -x -C "$legacy"
echo "Building untouched legacy source $baseline"
(
  cd "$legacy"
  pnpm install --frozen-lockfile
  pnpm --filter @salfanet/shared-types build
  pnpm --filter @salfanet/backend exec prisma generate
  # Use the same real database schema, but an unreachable DB during build.
  if [ "${mode:-legacy}" = independent-switch ]; then
    export NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$baseline"
  fi
  DATABASE_URL=mysql://build:build@127.0.0.1:1/build pnpm --filter @salfanet/backend build
  DATABASE_URL=mysql://build:build@127.0.0.1:1/build pnpm --filter @salfanet/frontend build
  for part in backend frontend; do
    out="$legacy/$part/.next/standalone/$part"
    [ -f "$out/server.js" ]
    if [ -d "$legacy/$part/public" ]; then mkdir -p "$out/public";cp -a "$legacy/$part/public/." "$out/public/";fi
    mkdir -p "$out/.next"
    cp -a "$legacy/$part/.next/static" "$out/.next/"
  done
)
# Same directory shape used by the real PM2 standalone installation.
for part in backend frontend; do
  mkdir -p "$app/$part/.next" "$stage/$part/.next"
  cp -a "$legacy/$part/.next/standalone" "$app/$part/.next/"
  cp -a "$ROOT/$part/.next/standalone" "$stage/$part/.next/"
done
# Marker identifies the legacy artifact (legacy API predates commit identity).
printf '%s\n' "$baseline" >"$app/.fixture-build"
printf '%s\n' "$target" >"$stage/.fixture-build"
# Seed genuine RADIUS schema records, not a new custom table.
sql() { mariadb -uroot --batch --skip-column-names hadramout_runtime -e "$1"; }
sql "INSERT INTO radcheck (username,attribute,op,value) VALUES ('ci_switch_card','Cleartext-Password',':=','fixture-only-password')"
assert_card() {
  [ "$(sql "SELECT COUNT(*) FROM radcheck WHERE username='ci_switch_card' AND attribute='Cleartext-Password' AND value='fixture-only-password'")" = 1 ]
}
assert_card
# Use the real backup/restore verifier; allow mysql to traverse the private
# lab parent only. The backup itself remains root-only.
chmod 711 "$DIR"
mkdir -m 700 "$DIR/verified-backup"
bash "$tool/db-backup-verify.sh" hadramout_runtime "$DIR/verified-backup" "$DIR/restore-instance"
(cd "$DIR/verified-backup" && sha256sum -c database.sha256)
# Switch the actual running PM2 apps to the stable fixture path.
pm2 delete hadramout-fixture-backend hadramout-fixture-frontend
PORT=3001 HOSTNAME=127.0.0.1 pm2 start "$app/backend/.next/standalone/backend/server.js" --name hadramout-fixture-backend --cwd "$app/backend/.next/standalone/backend"
PORT=3000 HOSTNAME=127.0.0.1 pm2 start "$app/frontend/.next/standalone/frontend/server.js" --name hadramout-fixture-frontend --cwd "$app/frontend/.next/standalone/frontend"
legacy_health() {
  [ "$(cat "$app/.fixture-build")" = "$baseline" ] || return 1
  if [ "${mode:-legacy}" = independent-switch ]; then
    verify_proxy_health "$baseline" "$origin" &&
    curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:3000/api/hadramout-health |
      node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{if(JSON.parse(s).commit!==process.argv[1])process.exit(1)}catch{process.exit(1)}})' "$baseline"
    return $?
  fi
  verify_proxy_health "" "$origin" &&
  curl --noproxy '*' -fsS --max-time 3 "$origin/api/health" |
    node -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{try{const v=JSON.parse(s);if(v.status!=="ok"||"commit" in v)process.exit(1)}catch{process.exit(1)}})'
}
candidate_health() {
  [ "$(cat "$app/.fixture-build")" = "$target" ] &&
  verify_proxy_health "$target" "$origin" && frontend_commit
}
wait_for() {
  for _ in $(seq 1 60); do if "$1"; then return 0;fi;sleep 2;done
  return 1
}
stop_apps() { pm2 stop hadramout-fixture-backend hadramout-fixture-frontend; }
start_apps() { pm2 restart hadramout-fixture-backend hadramout-fixture-frontend; }
wait_for legacy_health
assert_card
echo "PASS: legacy artifact live before switch"
# Use the exact production directory helper; write a fixture journal first.
printf '%s\n%s\n%s\n' "$baseline" "$stage" "$previous" >"$DIR/fixture-journal"
sync -f "$DIR"
stop_apps
bash "$tool/swap-dirs.sh" apply "$app" "$stage" "$previous"
sync -f "$DIR"
start_apps
wait_for candidate_health
assert_card
# Simulate a legitimate newer write after cutover, which must survive rollback.
sql "INSERT INTO radreply (username,attribute,op,value) VALUES ('ci_switch_card','Reply-Message','=','post-switch-write')"
assert_new_write() {
  [ "$(sql "SELECT COUNT(*) FROM radreply WHERE username='ci_switch_card' AND value='post-switch-write'")" = 1 ]
}
assert_new_write
assert_starlink_write() {
  if [ "$schema_mode" = starlink-additive ]; then
    [ "$(sql "SELECT COUNT(*) FROM starlink_terminals WHERE id='ci-starlink' AND name='Fixture dish' AND site='Fixture site'")" = 1 ]
  fi
}
if [ "$schema_mode" = starlink-additive ]; then
  sql "INSERT INTO starlink_terminals (id,name,site,createdAt,updatedAt) VALUES ('ci-starlink','Fixture dish','Fixture site',NOW(3),NOW(3))"
fi
assert_starlink_write
echo "PASS: candidate artifact live after switch; new write recorded"
stop_apps
bash "$tool/swap-dirs.sh" restore "$app" "$stage" "$previous"
sync -f "$DIR"
start_apps
wait_for legacy_health
assert_card
assert_new_write
assert_starlink_write
echo "PASS: old release restored without restoring over newer database writes"
# Reapply using the same stable path. No old backup is imported into the live DB.
stop_apps
bash "$tool/swap-dirs.sh" apply "$app" "$stage" "$previous"
sync -f "$DIR"
start_apps
wait_for candidate_health
assert_card
assert_new_write
assert_starlink_write
result=$(timeout 5 radtest -t pap hadramout_ci fixture-radius-only 127.0.0.1 0 testing123 2>&1 || true)
grep -q 'Access-Accept' <<<"$result"
rm -f "$DIR/fixture-journal"
echo "PASS: actual $mode baseline and candidate artifact switch, verified database backup, rollback and reapply; newer RADIUS rows retained. Not a full worker or panel acceptance."
