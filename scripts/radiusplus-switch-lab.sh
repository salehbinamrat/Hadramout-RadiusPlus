#!/bin/bash
# Disposable hosted Debian container only. Exercise a real RadiusPlus build pair,
# never import a foreign history or claim a signed release or a full VM upgrade.
set -Eeuo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${GITHUB_REPOSITORY:-}" = salehbinamrat/Hadramout-RadiusPlus ] || exit 2
[ "$(id -u)" = 0 ] && [ -f /etc/debian_version ] && [ "$(ps -p 1 -o comm=)" != systemd ] || exit 2
[ ! -e /var/www/salfanet-radius ] && [ "$(pwd -P)" = "$(realpath "${GITHUB_WORKSPACE:?}")" ] || exit 2
readonly baseline=aca57e0bfa2b108edb16fb09172c85d16fb10c08
repo_git() { git -c "safe.directory=$GITHUB_WORKSPACE" -C "$GITHUB_WORKSPACE" "$@"; }
[ "$(repo_git rev-parse HEAD)" = "$GITHUB_SHA" ]
[ "$GITHUB_SHA" != "$baseline" ] && repo_git merge-base --is-ancestor "$baseline" "$GITHUB_SHA" || exit 1
[ "$(repo_git rev-parse "$baseline^{tree}")" = 7f50e2fcb5e170750bab713504e6b74f7bf3ea7e ]
# Keep the panel's routine upgrade policy. A schema change also requires a
# pinned maintenance rehearsal on a populated database before switching builds.
switch_plan=$(PLUS_BASE="$baseline" node --input-type=module <<'NODE'
import {execFileSync} from 'node:child_process';
import {switchPlan} from './scripts/radiusplus-switch-plan.mjs';
const git = args => execFileSync('git',['-c','safe.directory='+process.env.GITHUB_WORKSPACE,...args],{encoding:'utf8'});
console.log(switchPlan(git,process.env.PLUS_BASE,process.env.GITHUB_SHA));
NODE
)
echo "RadiusPlus switch baseline=$baseline candidate=$GITHUB_SHA"
if [[ "$switch_plan" == maintenance-9-to-25-uploads-radius-rp01 || "$switch_plan" == maintenance-9-to-26-uploads-radius-rp01 ]]; then
  echo 'Testing the pinned RP-01 installer before the full gateway and RADIUS rehearsals.'
  if ! command -v python3 >/dev/null; then
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends python3
  fi
  node --test scripts/rp01-security.test.mjs
  switch_plan=${switch_plan%-rp01}
fi
if [[ "$switch_plan" == maintenance-9-to-25-uploads-radius || "$switch_plan" == maintenance-9-to-26-uploads-radius ]]; then
  echo 'Routine upgrade denied. Qualifying the pinned FreeRADIUS site before all prior rehearsals.'
  DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends freeradius-mysql freeradius-rest
  V24_DISPOSABLE_DB=yes bash scripts/radiusplus-site-lab.sh
  GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$GITHUB_WORKSPACE" \
    bash scripts/airmax-bridge-lab.sh "$switch_plan"
  node --test backend/tests/p0-hardening-suite.test.mjs scripts/radiusplus-switch-plan.test.mjs
  switch_plan=${switch_plan%-radius}
fi
# Minimal Bookworm lacks the interpreter used by the site migration.
# The disposable runner has already refreshed its Debian package indexes.
if [[ "$switch_plan" == maintenance-9-to-18-uploads || "$switch_plan" == maintenance-9-to-19-uploads || "$switch_plan" == maintenance-9-to-20-uploads || "$switch_plan" == maintenance-9-to-21-uploads || "$switch_plan" == maintenance-9-to-22-uploads || "$switch_plan" == maintenance-9-to-23-uploads || "$switch_plan" == maintenance-9-to-24-uploads || "$switch_plan" == maintenance-9-to-25-uploads || "$switch_plan" == maintenance-9-to-26-uploads ]] && ! command -v python3 >/dev/null; then
  DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends python3
fi
# Reuse the candidate health checks and the PM2, Nginx, MariaDB and FreeRADIUS fixture.
source frontend/vps-install/safe-update/debian-runtime-test.sh independent-fresh
[ "$target" = "$GITHUB_SHA" ] && [ "$schema_mode" = independent-fresh ] || exit 1

case "$switch_plan" in
  routine) echo 'Routine switch rehearsal with unchanged protected files.' ;;
  maintenance-9-to-18|maintenance-9-to-18-uploads|maintenance-9-to-19-uploads|maintenance-9-to-20-uploads|maintenance-9-to-21-uploads|maintenance-9-to-22-uploads|maintenance-9-to-23-uploads|maintenance-9-to-24-uploads|maintenance-9-to-25-uploads|maintenance-9-to-26-uploads)
    if [[ "$switch_plan" == maintenance-9-to-18-uploads || "$switch_plan" == maintenance-9-to-19-uploads || "$switch_plan" == maintenance-9-to-20-uploads || "$switch_plan" == maintenance-9-to-21-uploads || "$switch_plan" == maintenance-9-to-22-uploads || "$switch_plan" == maintenance-9-to-23-uploads || "$switch_plan" == maintenance-9-to-24-uploads || "$switch_plan" == maintenance-9-to-25-uploads || "$switch_plan" == maintenance-9-to-26-uploads ]]; then
      echo 'Running the pinned gateway maintenance checks after the real attachment access and revocation fixture.'
      bash frontend/vps-install/safe-update/host-readiness-test.sh
      node --test scripts/upload-proxy.test.mjs
    fi
    echo 'Routine update blocked. Running separate database maintenance rehearsal.'
    bash scripts/radiusplus-maintenance-db-lab.sh "$baseline" "$DIR"
    ;;
  *) exit 1 ;;
esac

# Exercise the production voucher transaction in a second, migrated database.
mariadb -uroot <<'SQL'
CREATE DATABASE hadramout_import_lab;
GRANT ALL PRIVILEGES ON hadramout_import_lab.* TO 'fixture'@'127.0.0.1';
SQL
(
  export DATABASE_URL="${DATABASE_URL%/*}/hadramout_import_lab" V24_DISPOSABLE_DB=yes
  pnpm --filter @salfanet/backend exec prisma migrate deploy
  pnpm --filter @salfanet/backend exec node --conditions=react-server --import tsx tests/voucher-import-mariadb.lab.ts
  pnpm --filter @salfanet/backend exec tsx tests/payment-concurrency-db.test.ts
)

# Validate the image PDF from real generated stock in an isolated print database.
mariadb -uroot -e "CREATE DATABASE phase2_print;
  GRANT ALL PRIVILEGES ON phase2_print.* TO 'fixture'@'127.0.0.1';"
(
  export DATABASE_URL="${DATABASE_URL%/*}/phase2_print" V24_DISPOSABLE_DB=yes
  export TEST_DATABASE_URL="$DATABASE_URL"
  pnpm --filter @salfanet/backend exec prisma migrate deploy
  pnpm --filter @salfanet/backend exec node --conditions=react-server --import tsx tests/voucher-pdf.lab.cjs
  pnpm --filter @salfanet/backend exec node --conditions=react-server --import tsx tests/voucher-access.lab.cjs
  pnpm --filter @salfanet/backend exec node --conditions=react-server --import tsx tests/profile-impact.lab.cjs
  pnpm --filter @salfanet/backend exec node --conditions=react-server --import tsx tests/print-stock.lab.cjs
)

# Queue claims and reconciliation must start without any existing subscribers.
mariadb -uroot -e "CREATE DATABASE phase5_radius;
  GRANT ALL PRIVILEGES ON phase5_radius.* TO 'fixture'@'127.0.0.1';"
(
  export DATABASE_URL="${DATABASE_URL%/*}/phase5_radius" V24_DISPOSABLE_DB=yes
  export TEST_DATABASE_URL="$DATABASE_URL"
  pnpm --filter @salfanet/backend exec prisma migrate deploy
  pnpm --filter @salfanet/backend exec node --conditions=react-server --import tsx tests/radius-retry.mariadb.lab.mjs
)

# Run each financial and subscriber scenario against a fresh, separate fixture.
for scenario in b01 b02 b03 b04 b05 b07 b08 b09 subscriber_payment; do
  name="phase5b_$scenario"
  if [[ $scenario == subscriber_payment ]]; then name=radiusplus_subscriber_payment_lab; fi
  mariadb -uroot -e "CREATE DATABASE ${name};
    GRANT ALL PRIVILEGES ON ${name}.* TO 'fixture'@'127.0.0.1';"
  (
    export DATABASE_URL="${DATABASE_URL%/*}/$name" V24_DISPOSABLE_DB=yes
    export TEST_DATABASE_URL="$DATABASE_URL"
    pnpm --filter @salfanet/backend exec prisma migrate deploy
    case "$scenario" in
      b0[1-5]) bash scripts/phase5b-finance-lab.sh "$scenario" ;;
      *) bash scripts/phase5b-subscribers-lab.sh "$scenario" ;;
    esac
  )
done

# RP-02: repeat the real Debian interface lookup and fail-closed fixtures.
# The SSH fixture is loopback-only. The inspection tests do not use a database.
node --test backend/tests/antenna-{monitor,inspection,scheduling}.test.mjs

# All network adapters are simulated. No router endpoint is used in this lab.
(
  cd backend
  node --import tsx --test tests/realtime-sources.lab.cjs tests/starlink-inventory.test.mjs
  node node_modules/vitest/vitest.mjs run --config tests/router-settings.lab.config.ts
  node node_modules/vitest/vitest.mjs run --config tests/router-diagnostics.lab.config.ts
)
for scenario in observations network_inventory starlink_links map; do
  name="radiusplus_${scenario}_lab"
  mariadb -uroot -e "CREATE DATABASE ${name};
    GRANT ALL PRIVILEGES ON ${name}.* TO 'fixture'@'127.0.0.1';"
  (
    export DATABASE_URL="${DATABASE_URL%/*}/$name" V24_DISPOSABLE_DB=yes
    export TEST_DATABASE_URL="$DATABASE_URL"
    pnpm --filter @salfanet/backend exec prisma migrate deploy
    cd backend
    case "$scenario" in
      observations) node node_modules/vitest/vitest.mjs run --config tests/router-observations.lab.config.ts ;;
      starlink_links) node node_modules/vitest/vitest.mjs run --config tests/starlink-links.lab.config.ts ;;
      map) MAP_DISPOSABLE_DB=yes node node_modules/vitest/vitest.mjs run --config tests/map-pages.lab.config.ts ;;
      network_inventory) node node_modules/vitest/vitest.mjs run --config tests/network-inventory.lab.config.ts ;;
    esac
  )
done

# Build the immutable base outside the checkout. The two servers carry their own build identities.
app="$DIR/plus-app"
stage="$DIR/plus-stage"
previous="$DIR/plus-previous"
mkdir "$app" "$stage"
repo_git archive "$baseline" | tar -xf - -C "$app"
(
  cd "$app"
  pnpm install --frozen-lockfile
  pnpm --filter @salfanet/shared-types build
  pnpm --filter @salfanet/backend exec prisma generate
  export NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$baseline"
  export DATABASE_URL="${DATABASE_URL%/*}/unavailable_during_build"
  pnpm --filter @salfanet/backend build
  pnpm --filter @salfanet/frontend build
)
for part in backend frontend; do
  out="$app/$part/.next/standalone/$part"
  test -f "$out/server.js"
  mkdir -p "$out/.next" "$out/public" "$stage/$part/.next"
  cp -a "$app/$part/.next/static" "$out/.next/"
  if [ -d "$app/$part/public" ]; then cp -a "$app/$part/public/." "$out/public/"; fi
  cp -a "$ROOT/$part/.next/standalone" "$stage/$part/.next/"
done
sql() { mariadb -uroot --batch --skip-column-names hadramout_runtime -e "$1"; }
sql "INSERT INTO radreply (username,attribute,op,value) VALUES ('plus_lab','Reply-Message','=','before')"
chmod 711 "$DIR"
mkdir -m 700 "$DIR/backup"
bash "$tool/db-backup-verify.sh" hadramout_runtime "$DIR/backup" "$DIR/verify"
(cd "$DIR/backup" && sha256sum -c database.sha256)
apps=(hadramout-fixture-backend hadramout-fixture-frontend)
pm2 delete "${apps[@]}"
for part in backend frontend; do
  out="$app/$part/.next/standalone/$part"
  port=3000
  if [ "$part" = backend ]; then port=3001; fi
  PORT=$port HOSTNAME=127.0.0.1 pm2 start "$out/server.js" --name "hadramout-fixture-$part" --cwd "$out"
done
verify_running() {
  local expected=$1 stored=$2 target=$1
  # Local target scopes the existing frontend_commit check to this specific build.
  wait_healthy
  [ "$(sql "SELECT GROUP_CONCAT(value ORDER BY id) FROM radreply WHERE username='plus_lab'")" = "$stored" ]
  echo "PASS: both running builds $expected, RADIUS records $stored"
}
switch_build() {
  pm2 stop "${apps[@]}"
  bash "$tool/swap-dirs.sh" "$1" "$app" "$stage" "$previous"
  pm2 restart "${apps[@]}"
  verify_running "$2" "$3"
}
verify_running "$baseline" before
switch_build apply "$GITHUB_SHA" before
sql "INSERT INTO radreply (username,attribute,op,value) VALUES ('plus_lab','Reply-Message','=','after')"
switch_build restore "$baseline" before,after
switch_build apply "$GITHUB_SHA" before,after
kill -0 "$radius_pid"
echo 'PASS: RadiusPlus switch, rollback and reapply retained both writes. No signed upgrade or reboot claim.'
