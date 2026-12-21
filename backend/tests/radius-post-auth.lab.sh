#!/usr/bin/env bash
# Disposable Debian container only. Requires the app's authorize, post-auth and
# accounting handlers on loopback, plus exactly one synthetic PPPoE account.
set -euo pipefail
umask 077
[[ ${ANTENNA_DISPOSABLE:-} == yes && -f /.dockerenv && $(ls /sys/class/net) == lo ]]
[[ -s /run/radius-lab-key ]]
db() {
  mariadb --no-defaults --protocol=socket --user=root --batch --skip-column-names phase_radsql -e "$1"
}
[[ $(db 'SELECT COUNT(*) FROM pppoe_users') == 1 ]]
[[ $(db "SELECT COUNT(*) FROM pppoe_users WHERE id='loopback-lab' AND username='phase5a' AND status='active' AND routerId='loopback-lab'") == 1 ]]
[[ $(db "SELECT COUNT(*) FROM nas WHERE id='loopback-lab' AND nasname='127.0.0.1'") == 1 ]]
[[ $(db 'SELECT COUNT(*) FROM hotspot_vouchers') == 0 ]]
check_auth() {
  local field=$1 expected=$2 before result
  before=$(db 'SELECT COALESCE(MAX(id),0) FROM radpostauth')
  # radclient returns nonzero on a Reject. Require an actual signed response
  # AND one matching SQL row. A timeout cannot count as a rejection.
  result=$(
    printf 'User-Name = "phase5a"\n%s = "lab-only-5a"\nNAS-IP-Address = 127.0.0.1\nNAS-Port = 0\nMessage-Authenticator = 0x00\n' "$field" |
      radclient -S /run/radius-lab-key -r 1 -t 5 -s 127.0.0.1 auth 2>&1 |
      awk '/Received Access-(Reject|Accept) / {print $2}' || true
  )
  [[ "$result" == "$expected" ]]
  [[ $(db "SELECT COUNT(*) FROM radpostauth WHERE id>$before") == 1 ]]
  [[ $(db "SELECT COUNT(*) FROM radpostauth WHERE id>$before AND username='phase5a' AND reply='$expected' AND LENGTH(pass)=0 AND authdate IS NOT NULL") == 1 ]]
}

restore_fixture() {
  db "UPDATE pppoe_users SET status='active' WHERE id='loopback-lab' AND username='phase5a' AND status='suspended'"
}
trap restore_fixture EXIT
if [[ ${1:-} == --late-hold ]]; then
  check_auth User-Password Access-Reject
  [[ $(db "SELECT status FROM pppoe_users WHERE id='loopback-lab'") == suspended ]]
  restore_fixture
  check_auth User-Password Access-Accept
  echo 'Late subscriber hold: signed rejection, recovery and two redacted SQL decisions'
  exit 0
fi
check_auth User-Password Access-Accept
check_auth CHAP-Password Access-Accept
db "UPDATE pppoe_users SET status='suspended' WHERE id='loopback-lab' AND username='phase5a' AND status='active'"
check_auth User-Password Access-Reject
check_auth CHAP-Password Access-Reject
restore_fixture
trap - EXIT
check_auth User-Password Access-Accept
echo 'PAP and CHAP, hold and recovery: five decisions, five rows, zero password bytes'

session="offline-$(cat /proc/sys/kernel/random/uuid)"
for stage in Start Interim-Update Stop Stop; do
  case "$stage" in
    Start) n=0; closed=0 ;;
    Interim-Update) n=1; closed=0 ;;
    Stop) n=2; closed=1 ;;
  esac
  radclient -S /run/radius-lab-key -r 1 -t 5 127.0.0.1 acct >/dev/null 2>&1 <<PACKET
User-Name = "phase5a"
NAS-IP-Address = 127.0.0.1
NAS-Port = 12
Acct-Session-Id = "$session"
Acct-Status-Type = $stage
Acct-Session-Time = $((60*n))
Acct-Input-Octets = $((1000*n))
Acct-Output-Octets = $((500*n))
Framed-IP-Address = 192.0.2.10
Framed-Protocol = PPP
PACKET
  [[ $(db "SELECT COUNT(*) FROM radacct WHERE acctsessionid='$session'") == 1 ]]
  [[ $(db "SELECT COUNT(*) FROM radacct WHERE acctsessionid='$session' AND username='phase5a' AND COALESCE(acctsessiontime,0)=$((60*n)) AND COALESCE(acctinputoctets,0)=$((1000*n)) AND COALESCE(acctoutputoctets,0)=$((500*n)) AND (acctstoptime IS NOT NULL)=$closed") == 1 ]]
done
echo 'Accounting: one session after Start, Interim, Stop and repeated Stop'
