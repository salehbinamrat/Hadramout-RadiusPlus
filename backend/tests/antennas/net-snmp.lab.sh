#!/bin/bash
# Debian lab only, non-root. No interface other than loopback.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
[[ $EUID != 0 ]] || exit 2
daemon=${SNMP_LAB_DAEMON:-/usr/sbin/snmpd}
client=${SNMP_LAB_CLIENT:-/usr/bin/snmpget}
[[ -x $daemon && -x $client ]] || exit 2
work=$(mktemp -d)
pid=''
cleanup() {
  if [[ $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
mkdir "$work/agent" "$work/client"
export MIBS='' HOME="$work" SNMP_PERSISTENT_DIR="$work/agent" SNMPCONFPATH="$work/agent"
cat > "$work/get" <<'SH'
#!/bin/sh
case "$2" in
 *.5.1) printf '%s\ninteger\n-66\n' "$2" ;;
 *.8.1) printf '%s\ninteger\n-92\n' "$2" ;;
esac
SH
chmod 700 "$work/get"
port=$((30000+RANDOM))
community=$(openssl rand -hex 12)
auth=$(openssl rand -hex 12)
privacy=$(openssl rand -hex 12)
cat > "$work/agent/main.conf" <<CFG
agentAddress udp:127.0.0.1:$port
rocommunity $community 127.0.0.1 .1.3.6.1.4.1.41112
createUser monitor SHA-256 $auth AES $privacy
rouser monitor priv .1.3.6.1.4.1.41112
pass .1.3.6.1.4.1.41112 $work/get
CFG
"$daemon" -f -Le -C -c "$work/agent/main.conf" -p "$work/pid" >"$work/log" 2>&1 &
pid=$!
sleep 2
kill -0 "$pid"
export SNMPCONFPATH="$work/client" SNMP_PERSISTENT_DIR="$work/client"
for ver in v2c v3; do
  VER=$ver COMMUNITY=$community AUTH=$auth PRIVACY=$privacy node --input-type=module > "$work/client/snmp.conf" <<'JS'
import {snmpConfig} from './backend/src/server/antennas/transport.ts'
const {VER,COMMUNITY,AUTH,PRIVACY}=process.env
process.stdout.write(snmpConfig({config:{snmp:VER},credentials:{community:COMMUNITY,snmpUser:'monitor',auth:AUTH,privacy:PRIVACY}}))
JS
  "$client" -Oqv -t 2 -r 0 "udp:127.0.0.1:$port" .1.3.6.1.4.1.41112.1.4.5.1.5.1 .1.3.6.1.4.1.41112.1.4.5.1.8.1 > "$work/out"
  node --input-type=module -e "import {snmpValues} from './backend/src/server/antennas/transport.ts';import {readFileSync} from 'node:fs';const v=snmpValues(readFileSync(0,'utf8'));if(v.signal!==-66||v.noise!==-92)process.exit(1)" < "$work/out"
  echo "PASS loopback Net-SNMP $ver"
done
