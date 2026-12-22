#!/bin/bash
# Runs ONLY inside a new QEMU guest. Refuse an ordinary server even if run by root.
set -Eeuo pipefail
umask 022
echo "CHECK entering"
app=/var/www/salfanet-radius
state=/var/lib/phase5a
[[ $EUID == 0 && $(hostname) == radiusplus-5a && $(ps -p 1 -o comm=) == systemd &&
   $(cat /sys/class/dmi/id/product_serial) == RADIUSPLUS-5A && $PWD == "$app" &&
   ${2:-} =~ ^1[23]$ && ${3:-} =~ ^[a-f0-9]{40}$ && $(cat tools/revision) == "$3" ]] || exit 2
source /etc/os-release
[[ $ID == debian && $VERSION_ID == "$2" ]] || exit 2
commit=$3
boot=$(cat /proc/sys/kernel/random/boot_id)
source frontend/vps-install/safe-update/http-health.sh
export PATH=/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
account=salfanet
as_app() { runuser -u "$account" -- env HOME=/home/salfanet PATH="$PATH" "$@"; }
mark() { step=$1; echo "CHECK $step"; }
step=initial
trap 'echo "FAIL $step $LINENO" >&2' ERR

health() {
  verify_proxy_health "$commit" http://127.0.0.1 &&
    curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1/api/hadramout-health |
      node -e 'let b="";process.stdin.on("data",x=>b+=x).on("end",()=>{if(JSON.parse(b).commit!==process.argv[1])process.exit(1)})' "$commit" &&
    as_app pm2 jlist | node -e '
      let data="";process.stdin.on("data",b=>data+=b).on("end",()=>{
        const apps=JSON.parse(data);
        const names=apps.filter(a=>a.pm2_env.status==="online"&&a.pid>0).map(a=>a.name);
        if (apps.length!==4 || !["frontend","backend","cron","wa"].every(n=>names.includes("salfanet-"+n))) process.exit(1);
        process.stdout.write(JSON.stringify(names));
      });' >"$state/processes.json" &&
    curl --noproxy '*' -fsS --max-time 4 http://127.0.0.1:4000/status -o /dev/null
}
wait_healthy() {
  local i
  for i in {1..48}; do
    if health 2>/dev/null; then return 0; fi
    sleep 2
  done
  # Fixed labels only. Never send a process dump or an HTTP body to CI.
  for endpoint in 80/admin/login 80/api/health 80/api/hadramout-health 4000/status; do
    local code
    code=$(curl --noproxy '*' --silent -m 6 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$endpoint" || true)
    echo "CHECK endpoint_${endpoint%%/*}_${code:-000}"
  done
  return 1
}
check_services() {
  local svc
  for svc in nginx mariadb freeradius pm2-salfanet; do
    mark "$svc"
    systemctl is-enabled --quiet "$svc"
    systemctl is-active --quiet "$svc"
  done
  mark pm2_unit
  source frontend/vps-install/pm2-readiness.sh
  rp_pm2_boot_unit "$account"
  local pid
  pid=$(systemctl show --property=MainPID --value pm2-salfanet.service)
  [[ $pid =~ ^[1-9][0-9]*$ && $pid == "$(cat /home/salfanet/.pm2/pm2.pid)" ]]
  [[ $(ps -o user= -p "$pid" | xargs) == "$account" ]]
  mark health
  wait_healthy
  rp_pm2_processes "$account" "$app" live
  rp_pm2_processes "$account" "$app" saved
  mark radius
  # Only local FreeRADIUS PAP and a synthetic account, no live NAS.
  local response
  response=$(timeout 12 radtest -t pap phase5a lab-only-5a 127.0.0.1 0 testing123 2>&1 || true)
  grep -q 'Access-Accept' <<<"$response"
}
install_guest() {
  [[ ! -e $state && ! -e .env && $(ls /sys/class/net) == lo ]] || exit 2
  mark packages
  test -d /var/lib/mysql/mysql
  install -d -m700 "$state" "$state/evidence"
  printf '%s\n' "$boot" >"$state/first"
  install -m600 /dev/null /run/phase5a-lab
  mark runtime
  test -x /usr/sbin/useradd
  useradd -m --shell /usr/sbin/nologin "$account"
  install -d -o "$account" -g "$account" logs /var/data/salfanet/baileys_auth /var/data/salfanet/uploads
  install -m755 tools/node /usr/local/bin/node
  # Keep the privileged startup CLI outside the writable app and the swap.
  install -d -m755 /opt/phase5a
  mv tools/node_modules /opt/phase5a/
  chown -R root:root /opt/phase5a
  ln -s /opt/phase5a/node_modules/pm2/bin/pm2 /usr/local/bin/pm2
  as_app node --version
  chown "$account:$account" "$app"
  as_app test -x /usr/local/bin/pm2
  systemctl enable --now mariadb nginx freeradius
  cp deploy/ecosystem.config.js ecosystem.config.js
  mark database
  local secret
  secret=$(openssl rand -hex 24)
  mariadb -uroot <<SQL
CREATE DATABASE phase5_live CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'phase5'@'127.0.0.1' IDENTIFIED BY '$secret';
GRANT ALL PRIVILEGES ON phase5_live.* TO 'phase5'@'127.0.0.1';
SQL
  install -m600 -o "$account" -g "$account" /dev/null .env
  cat > .env <<EOF
DATABASE_URL=mysql://phase5:$secret@127.0.0.1:3306/phase5_live
NEXTAUTH_SECRET=$(openssl rand -hex 32)
CRON_SECRET=$(openssl rand -hex 32)
AGENT_JWT_SECRET=$(openssl rand -hex 32)
NEXTAUTH_URL=http://127.0.0.1
SERVER_API_URL=http://127.0.0.1:3001
BACKEND_URL=http://127.0.0.1:3001
ALLOWED_ORIGINS=http://127.0.0.1
TRUSTED_PROXIES=127.0.0.1,::1
NEXT_TELEMETRY_DISABLED=1
TZ=Asia/Aden
UPLOAD_DIR=/var/data/salfanet/uploads
EOF
  for part in backend frontend; do
    ln -s ../.env "$part/.env"
    install -m600 -o "$account" -g "$account" .env "$part/.next/standalone/$part/.env"
  done
  [[ -z $(ip -4 route show default) ]]
  set -a; source .env; set +a
  (cd backend && CHECKPOINT_DISABLE=1 node node_modules/prisma/build/index.js migrate deploy)
  mark database_restore
  bash scripts/phase5a/database.sh
  mark file_restore
  bash scripts/phase5a/files.sh "$state/evidence/files.json"
  mark login_seed
  bash scripts/phase5a/login.sh seed
  mark proxy
  cat >/etc/nginx/sites-available/phase5a <<'NGINX'
server {
    listen 127.0.0.1:80 default_server;
    server_name 127.0.0.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    location /api/auth/ { proxy_pass http://127.0.0.1:3000; }
    location = /api/hadramout-health { proxy_pass http://127.0.0.1:3000; }
    location /api/ { proxy_pass http://127.0.0.1:3001; }
    location / { proxy_pass http://127.0.0.1:3000; }
}
NGINX
  rm -f /etc/nginx/sites-enabled/default
  ln -s /etc/nginx/sites-available/phase5a /etc/nginx/sites-enabled/phase5a
  nginx -t
  systemctl restart nginx
  printf '\nphase5a Cleartext-Password := "lab-only-5a"\n' >>/etc/freeradius/3.0/mods-config/files/authorize
  freeradius -XC >/dev/null
  systemctl restart freeradius
  # Use the shipping PM2 step with the prebuilt payload, never download in the guest.
  mark pm2_installer
  (
    export APP_DIR="$app" APP_USER="$account" APP_GROUP="$account"
    source frontend/vps-install/install-pm2.sh
    install_pm2
    mark pm2_start
    start_pm2_app
    mark pm2_retry
    before=$(cat /home/salfanet/.pm2/pm2.pid)
    sha256sum /home/salfanet/.pm2/dump.pm2 /etc/systemd/system/pm2-salfanet.service >"$state/pm2.sha256"
    if install_pm2 >/dev/null 2>&1; then exit 1; fi
    [[ $before == "$(cat /home/salfanet/.pm2/pm2.pid)" ]]
    sha256sum --status -c "$state/pm2.sha256"
    rp_pm2_processes "$account" "$app" live
    printf '%s\n' "$boot" >"$state/pm2-checked"
  )
  # Start a fresh daemon from the generated unit, retaining guest-only restrictions.
  as_app pm2 kill >/dev/null
  install -d -m755 /etc/systemd/system/pm2-salfanet.service.d
  cat >/etc/systemd/system/pm2-salfanet.service.d/phase5a.conf <<'UNIT'
[Unit]
After=mariadb.service
[Service]
IPAddressDeny=any
IPAddressAllow=localhost
UNIT
  systemctl daemon-reload
  mark resurrection
  systemctl start pm2-salfanet.service
  check_services
  mark interrupted_switch
  bash scripts/phase5a/rollback.sh interrupt "$commit"
  mark installed
  printf '%s\n' "$commit" >"$state/installed"
}
offline() {
  [[ $(cat "$state/installed") == "$commit" && -f $state/first && $(cat "$state/first") != "$boot" ]] || exit 2
  mark offline
  [[ $(ls /sys/class/net) == lo && -z $(ip -4 route show default) && -z $(ip -6 route show default) ]]
  install -m600 /dev/null /run/phase5a-lab
  set -a; source .env; set +a
  check_services
  [[ $(cat "$state/pm2-checked") == "$(cat "$state/first")" ]]
  mark verify_rollback
  bash scripts/phase5a/rollback.sh verify "$commit"
  mark diagnostics
  bash scripts/phase5a/diagnose.sh >"$state/local-readiness"
  mark persistence
  [[ $(mariadb -N -B -uroot phase5_live -e "SELECT ROUND(balance) FROM pppoe_users WHERE id='p5-user'") == 5200 ]]
  [[ $(mariadb -N -B -uroot phase5_restore -e "SELECT ROUND(balance) FROM pppoe_users WHERE id='p5-user'") == 4000 ]]
  mark login
  if ! bash scripts/phase5a/login.sh check; then
    echo "FAIL login 1"
    exit 1
  fi
  mark outage
  systemctl stop mariadb
  local code="" start elapsed
  for i in {1..20}; do
    code=$(curl --noproxy '*' -sS --max-time 10 -o /dev/null -w '%{http_code}' http://127.0.0.1/api/health || true)
    if [[ $code == 503 ]]; then break; fi
    sleep 1
  done
  [[ $code == 503 ]]
  mark recovery
  start=$(date +%s%3N)
  systemctl start mariadb
  wait_healthy
  elapsed=$(( $(date +%s%3N) - start ))
  mark evidence
  python3 -I - "$commit" "$VERSION_ID" "$elapsed" >"$state/offline.json" <<'PY'
import json, sys
from pathlib import Path
state = Path('/var/lib/phase5a')
evidence = {key: json.loads((state/'evidence'/(key+'.json')).read_text()) for key in ['files','database','login','rollback']}
print(json.dumps(dict(
    commit=sys.argv[1], debian=sys.argv[2], firstBoot=(state/'first').read_text().strip(),
    secondBoot=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),
    interfaces=[entry.name for entry in Path('/sys/class/net').iterdir()],
    uptimeMs=int(float(Path('/proc/uptime').read_text().split()[0])*1000),
    pm2Installer=dict(ok=True, saved=True, retryBlocked=True, unitRestored=True),
    pm2=json.loads((state/'processes.json').read_text()), nginx=True, mariadb=True,
    freeradius=True, health=True, outage503=True, recoveryMs=int(sys.argv[3]), **evidence)))
PY
}
case ${1:-} in
  install) install_guest ;;
  offline) offline ;;
  *) exit 2 ;;
esac
