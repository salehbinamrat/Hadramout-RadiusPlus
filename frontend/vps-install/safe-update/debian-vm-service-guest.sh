#!/bin/bash
# CI guest only: real runtime recovery using synthetic DB, no approved release.
set -Eeuo pipefail
umask 077
[ "$(id -u)" = 0 ] && [ "$(hostname)" = hadramout-reboot-lab ] && [ -f /opt/hadramout-reboot-fixture/isolated-guest ] || exit 2
[ -f /etc/debian_version ] && [ "$(ps -p 1 -o comm=)" = systemd ] || exit 2
state=/var/lib/hadramout-update
private=$state/private
lib=/usr/local/lib/hadramout-update
app=/var/www/salfanet-radius
user=labapp
unit=pm2-labapp.service
as_app(){ runuser -u "$user" -- env HOME=/home/labapp PATH=/usr/local/bin:/usr/bin:/bin "$@"; }
git_app(){ as_app git -c user.name=Fixture -c user.email=fixture@example.invalid "$@"; }
source "$lib/http-health.sh"
load(){
  mapfile -t meta <"$private/runtime-meta"
  local_sha=${meta[0]};target_sha=${meta[1]};stage=${meta[2]};previous=${meta[3]}
  [[ "$local_sha" =~ ^[a-f0-9]{40}$ && "$target_sha" =~ ^[a-f0-9]{40}$ ]]
  [[ "$stage" =~ ^/var/www/\.hadramout-stage-[a-f0-9]{40}-[0-9]+$ && "$previous" =~ ^/var/www/\.hadramout-previous-[a-f0-9]{40}-[0-9]+$ ]]
}
online(){
  as_app pm2 jlist | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{const p=JSON.parse(s);for(const n of ["salfanet-frontend","salfanet-backend","salfanet-cron","salfanet-wa"])if(!p.some(x=>x.name===n&&x.pm2_env.status==="online"))process.exit(1)})'
}
health(){
  if [ "$local_sha" = "c1c75d94aa2f25acd2f2414c9eb381040a3c5414" ] || [ "$local_sha" = "3cb06bde855b81ae76a30c7da3f6f982a05fa25f" ];then
    [ "$(git_app -C "$app" rev-parse HEAD)" = "$local_sha" ] &&
    verify_proxy_health "$local_sha" http://127.0.0.1 && online
    return $?
  fi
  # This exact legacy baseline predates the build-SHA health API.
  [ "$(git_app -C "$app" rev-parse HEAD)" = "$local_sha" ] &&
  verify_proxy_health "" http://127.0.0.1 &&
  online &&
  curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1/api/health |
  node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{const v=JSON.parse(s);if(v.status!=="ok"||"commit" in v)process.exit(1)})'
}
wait_health(){
  for _ in $(seq 1 90);do if health;then return 0;fi;sleep 2;done
  return 1
}
card(){
  [ "$(mariadb -uroot -N -B hadramout_vm -e "SELECT COUNT(*) FROM radcheck WHERE username='ci_vm_card' AND value='vm-fixture-only'")" = 1 ]
}
case "${1:-}" in
setup|setup-current|setup-independent|setup-independent-current)
  [ -f "$private/fixture-meta" ] && [ -f "$private/swap.journal" ] && [ ! -e "$private/runtime-meta" ]
  grep -q '"errorCode":"rollback"' "$state/status.json"
  mapfile -t old <"$private/fixture-meta"
  [[ "${old[2]}" =~ ^/var/www/\.hadramout-stage-[a-f0-9]{40}-[0-9]+$ ]]
  [ "$(git_app -C "$app" rev-parse HEAD)" = "${old[0]}" ]
  [ "$(git_app -C "${old[2]}" rev-parse HEAD)" = "${old[1]}" ]
  systemctl disable --now hadramout-lab-consumer.service
  systemctl stop hadramout-update-recover.service
  systemctl reset-failed "hadramout-update-verify@$user.service" || true
  # Archive the previous synthetic test evidence, never clear a real recovery.
  archive="$private/completed-synthetic-fixture"
  mkdir -m 700 "$archive"
  mv -T "$app" "$archive/old-tree"
  mv -T "${old[2]}" "$archive/new-tree"
  for f in fixture-meta swap.journal request armed-boot consumer-boot;do mv "$private/$f" "$archive/$f";done
  mv "$state/status.json" "$archive/status.json"
  DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl xz-utils openssl mariadb-server mariadb-client nginx freeradius freeradius-utils rsync build-essential python3 pkg-config
  tmp=$(mktemp -d)
  version=v24.22.3
  # Match the owner screenshot for the independent current-host lab.
  if [ "$1" = setup-current ] || [ "$1" = setup-independent-current ];then version=v22.24.0;fi
  filename=node-$version-linux-x64.tar.xz
  base=https://nodejs.org/dist/$version
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 "$base/$filename" -o "$tmp/$filename"
  (cd "$tmp";awk -v n="$filename" '$2==n{print}' SHASUMS256.txt > selected;[ "$(wc -l <selected)" = 1 ];sha256sum -c selected)
  (umask 022; tar -xJf "$tmp/$filename" -C /usr/local --strip-components=1)
  rm -rf "$tmp"
  # The supervisor uses a fixed system PATH. Do not inherit npm's global
  # prefix or the root-only fixture umask when installing public executables.
  (umask 022; /usr/local/bin/node /usr/local/lib/node_modules/npm/bin/npm-cli.js install --global --prefix /usr/local pnpm@11.21.0 pm2@6.0.8 --no-audit --no-fund)
  # Check resolution and actual execution under the SAME unprivileged account
  # before the build. Keep all fixture state and credentials mode 0700/0600.
  for executable in node npm pnpm pm2;do
    [ -x "/usr/local/bin/$executable" ]
    resolved=$(as_app bash -c 'command -v "$1"' bash "$executable") || { echo "Tool unavailable to labapp: $executable" >&2;exit 1; }
    [ "$resolved" = "/usr/local/bin/$executable" ]
  done
  [ "$(as_app node --version)" = "$version" ]
  [ "$(as_app pnpm --version)" = 11.21.0 ]
  # pm2 --version starts its daemon; use its package metadata instead.
  [ "$(as_app node -p 'require("/usr/local/lib/node_modules/pm2/package.json").version')" = 6.0.8 ]
  echo "PASS: pinned Node $version, pnpm and PM2 are accessible to labapp before build."
  trap 'rc=$?; echo "Legacy runtime setup failed at line $LINENO (exit $rc)" >&2; bash /opt/hadramout-reboot-fixture/lab-build-diagnostics.sh report >&2 || true; exit "$rc"' ERR
  bash /opt/hadramout-reboot-fixture/lab-build-diagnostics.sh setup
  install -m 644 /home/laboperator/source.bundle /home/labapp/source.bundle
  install -d -o "$user" -g "$user" "$app" /var/data/salfanet/baileys_auth /var/data/salfanet/uploads
  git_app clone --no-checkout /home/labapp/source.bundle "$app"
  local_sha=6a8104a611262669222a7cf8bb647d1cf0716038
  if [ "$1" = setup-current ];then local_sha=c1c75d94aa2f25acd2f2414c9eb381040a3c5414;fi
  if [ "$1" = setup-independent ] || [ "$1" = setup-independent-current ];then local_sha=3cb06bde855b81ae76a30c7da3f6f982a05fa25f;fi
  git_app -C "$app" cat-file -e "$local_sha^{commit}"
  [[ "$local_sha" =~ ^[a-f0-9]{40}$ ]]
  git_app -C "$app" checkout --detach "$local_sha"
  systemctl enable --now mariadb nginx freeradius
  mariadb -uroot <<'SQL'
CREATE DATABASE hadramout_vm;
CREATE USER 'fixture'@'127.0.0.1' IDENTIFIED BY 'fixture';
GRANT ALL PRIVILEGES ON hadramout_vm.* TO 'fixture'@'127.0.0.1';
SQL
  cat >"$app/.env" <<EOF
DATABASE_URL=mysql://fixture:fixture@127.0.0.1:3306/hadramout_vm
NEXTAUTH_SECRET=$(openssl rand -hex 32)
CRON_SECRET=$(openssl rand -hex 32)
NEXTAUTH_URL=http://127.0.0.1
NEXT_TELEMETRY_DISABLED=1
UPLOAD_DIR=/var/data/salfanet/uploads
EOF
  chown "$user:$user" "$app/.env";chmod 600 "$app/.env"
  for part in frontend backend;do ln -s ../.env "$app/$part/.env";chown -h "$user:$user" "$app/$part/.env";done
  # Separate initial preparation commands so diagnostics identify exact failure.
  as_app bash -ec 'cd "$1";pnpm install --frozen-lockfile' bash "$app"
  as_app bash -ec 'cd "$1";pnpm --filter @salfanet/shared-types build' bash "$app"
  as_app bash -ec 'cd "$1";pnpm --filter @salfanet/backend exec prisma generate' bash "$app"
  as_app bash -ec 'cd "$1";pnpm --filter @salfanet/backend exec prisma db push --skip-generate' bash "$app"
  as_app env NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT="$local_sha" DATABASE_URL=mysql://build:build@127.0.0.1:1/build NEXT_TELEMETRY_DISABLED=1 bash -c 'cd "$1";set -e;pnpm --filter @salfanet/backend build;pnpm --filter @salfanet/frontend build' bash "$app"
  as_app bash -c 'set -e;cd "$1";for part in backend frontend;do out="$part/.next/standalone/$part";test -f "$out/server.js";if [ -d "$part/public" ];then mkdir -p "$out/public";cp -a "$part/public/." "$out/public/";fi;mkdir -p "$out/.next";cp -a "$part/.next/static" "$out/.next/";cp -L "$part/.env" "$out/.env";done;cp deploy/ecosystem.config.js ecosystem.config.js;mkdir -p logs' bash "$app"
  mariadb -uroot hadramout_vm -e "INSERT INTO radcheck (username,attribute,op,value) VALUES ('ci_vm_card','Cleartext-Password',':=','vm-fixture-only')"
  cat >/etc/nginx/sites-available/hadramout-lab <<'NGINX'
server {
 listen 80 default_server;
 server_name _;
 location /api/auth/ { proxy_pass http://127.0.0.1:3000; }
 location /api/ { proxy_pass http://127.0.0.1:3001; }
 location / { proxy_pass http://127.0.0.1:3000; }
}
NGINX
  rm -f /etc/nginx/sites-enabled/default
  ln -s /etc/nginx/sites-available/hadramout-lab /etc/nginx/sites-enabled/hadramout-lab
  nginx -t;systemctl reload nginx
  printf '\nhadramout_vm Cleartext-Password := "vm-radius-only"\n' >>/etc/freeradius/3.0/mods-config/files/authorize
  freeradius -XC >/dev/null 2>&1
  systemctl restart freeradius
  # Build the real PM2 dump with no production credentials or linked WhatsApp.
  as_app bash -c 'cd "$1";set -a;source .env;set +a;pm2 start ecosystem.config.js;pm2 save;pm2 kill' bash "$app"
  cat >/etc/systemd/system/$unit <<'UNIT'
[Unit]
Description=PM2 labapp process manager
After=network-online.target mariadb.service hadramout-update-recover.service
Requires=hadramout-update-recover.service
Wants=hadramout-update-verify@labapp.service

[Service]
Type=forking
User=labapp
Environment=PATH=/usr/local/bin:/usr/bin:/bin
Environment=PM2_HOME=/home/labapp/.pm2
PIDFile=/home/labapp/.pm2/pm2.pid
ExecStart=/usr/local/bin/pm2 resurrect
ExecStop=/usr/local/bin/pm2 kill
Restart=on-failure
# Real services may call one another, but cannot contact external networks.
IPAddressDeny=any
IPAddressAllow=localhost

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --now "$unit"
  wait_health
  card
  # Interrupted candidate is a Git fixture only; actual old runtime remains
  # the full built source and will be recovered unchanged at next boot.
  stamp=$(date +%s)
  seed=$(mktemp -d /var/www/.hadramout-runtime-seed-XXXXXX)
  chown "$user" "$seed"
  git_app clone -q "$app" "$seed/new"
  as_app bash -c 'printf "interrupted fixture\n" > "$1/.ci-interrupted-candidate"' bash "$seed/new"
  git_app -C "$seed/new" add .ci-interrupted-candidate
  git_app -C "$seed/new" commit -qm 'interrupted candidate fixture'
  target_sha=$(git_app -C "$seed/new" rev-parse HEAD)
  stage="/var/www/.hadramout-stage-$target_sha-$stamp"
  previous="/var/www/.hadramout-previous-$local_sha-$stamp"
  mv -T "$seed/new" "$stage";rmdir "$seed"
  printf '%s\n%s\n%s\n%s\n' "$local_sha" "$target_sha" "$stage" "$previous" >"$private/runtime-meta"
  echo 'PASS: real four-process PM2 runtime, Nginx, MariaDB and FreeRADIUS before interruption.'
  ;;
arm)
  load
  systemctl stop "$unit" hadramout-update-recover.service
  printf '%s\n%s\n' "$target_sha" "$(printf '%064d' 3)" >"$private/request"
  printf '%s\n%s\n%s\n' "$local_sha" "$stage" "$previous" >"$private/swap.journal"
  printf '{"phase":"running","step":"switch","targetCommit":"%s"}\n' "$target_sha" >"$state/status.json"
  sync -f "$private"
  bash "$lib/swap-dirs.sh" apply "$app" "$stage" "$previous"
  sync -f /var/www
  [ "$(git_app -C "$app" rev-parse HEAD)" = "$target_sha" ]
  cat /proc/sys/kernel/random/boot_id >"$private/runtime-armed-boot"
  sync -f "$private"
  ;;
verify)
  load
  [ "$(cat "$private/runtime-armed-boot")" != "$(cat /proc/sys/kernel/random/boot_id)" ]
  for _ in $(seq 1 150);do
    if [ ! -e "$private/swap.journal" ] && grep -q '"errorCode":"recovered"' "$state/status.json";then break;fi
    sleep 2
  done
  [ ! -e "$private/swap.journal" ]
  grep -q '"phase":"error"' "$state/status.json"
  grep -q '"errorCode":"recovered"' "$state/status.json"
  [ "$(git_app -C "$app" rev-parse HEAD)" = "$local_sha" ]
  [ "$(git_app -C "$stage" rev-parse HEAD)" = "$target_sha" ]
  systemctl is-active --quiet "$unit"
  for svc in mariadb nginx freeradius;do systemctl is-active --quiet "$svc";done
  wait_health
  card
  result=$(timeout 10 radtest -t pap hadramout_vm vm-radius-only 127.0.0.1 0 testing123 2>&1 || true)
  grep -q Access-Accept <<<"$result"
  echo 'PASS: original runtime, database row, RADIUS auth and four PM2 processes restored; actual verifier removed journal after health and PM2 save.'
  ;;
*) exit 2;;
esac
