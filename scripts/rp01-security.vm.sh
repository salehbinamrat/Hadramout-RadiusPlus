#!/bin/bash
# Import as /run/lab/run on the second read-only virtio drive, only in the
# isolated QEMU guest. Never run from a checkout or on an installed server.
set -euo pipefail
[[ $EUID == 0 && $PWD == /run/lab && -e /dev/vdb &&
   $(cat /sys/block/vdb/ro) == 1 && $(ls /sys/class/net) == lo &&
   $(systemd-detect-virt --vm) == qemu && ! -e /var/www/salfanet-radius &&
   ! -e /etc/fail2ban/jail.local && ! -e /etc/fail2ban/jail.d/hadramout-radiusplus.local &&
   $(ufw status) == 'Status: inactive' ]] || exit 77
grep -qw 'rp01_fixture=1' /proc/cmdline || exit 77
trap 'echo "RP01 FAILED at $LINENO"' ERR
echo "RP01 BOOT $(cat /etc/debian_version)"
export INSTALL_LOG=/run/lab/installer.log INSTALL_LOG_INITIALIZED=true
export DEPLOY_ENV=vm RADIUSPLUS_INTERFACE=lan0 RADIUSPLUS_ADMIN_IPV4=192.0.2.55 RADIUSPLUS_NAS_IPV4=192.0.2.7
ip netns add client
ip link add lan0 type veth peer name station netns client
ip addr add 192.0.2.1/24 dev lan0
ip link set lan0 up
ip -n client link set lo up
ip -n client link set station up
for src in 7 8 55; do ip -n client address add 192.0.2.$src/24 dev station; done
mkdir -p /var/log/nginx
systemctl start nginx
for port in 2244 80 443;do ufw allow in on lan0 from 192.0.2.55 to any port "$port" proto tcp; done
for port in 1812 1813;do ufw allow in on lan0 from 192.0.2.7 to any port "$port" proto udp;done
ufw allow in on lan0 from 192.0.2.55 to any port 8443 proto tcp
ufw --force enable
# Start with a working operator policy and a nonstandard SSH port.
echo '# existing operator file' >/etc/fail2ban/jail.local
echo -e '[sshd]\nbackend = systemd\nport = 2244' >/etc/fail2ban/jail.d/fixture.local
systemctl restart fail2ban
RADIUS_LOCAL_SECRET=$(od -An -N24 -tx1 /dev/urandom | tr -d "[:space:]")
export RADIUS_LOCAL_SECRET
source ./debian/install-security.sh
echo "RP01 verifying ssh"
python3 -I security-policy.py ssh
echo "RP01 verifying firewall"
configure_ufw
echo "RP01 verifying fail2ban"
before=$(iptables -S ufw-user-input)
jail=/etc/fail2ban/jail.d/hadramout-radiusplus.local
install_security_debian
echo RP01-RUN1
sha=$(sha256sum "$jail")
install_security_debian
[[ $(sha256sum "$jail") == "$sha" ]]
echo RP01-RERUN
[[ $(cat /etc/fail2ban/jail.local) == '# existing operator file' && $(iptables -S ufw-user-input) = "$before" ]]
echo RP01-PRESERVED
if RADIUSPLUS_NAS_IPV4=192.0.2.8 configure_ufw;then exit 1;fi
if RADIUSPLUS_INTERFACE=lo configure_ufw;then exit 1;fi
iptables -I INPUT -p udp --dport 1812 -j ACCEPT
if configure_ufw; then exit 1; fi
iptables -D INPUT -p udp --dport 1812 -j ACCEPT
echo RP01-REJECTED
ip netns exec client nc -w3 -s 192.0.2.55 -z 192.0.2.1 2244
if ip netns exec client nc -w2 -s 192.0.2.8 -z 192.0.2.1 2244; then exit 1; fi
for port in 1812 1813; do
  timeout 8 nc -u -l 192.0.2.1 "$port" >/run/packets &
  listener=$!
  sleep 1
  for src in 8 7; do echo "from-$src"|ip netns exec client nc -w1 -u -s "192.0.2.$src" 192.0.2.1 "$port";done
  wait "$listener" || [[ $? = 124 ]]
  [[ $(cat /run/packets) = from-7 ]]
done
echo RP01-PACKETS
# Synthetic address in the private namespace. Exercise the actual loaded action.
fail2ban-client set sshd banip 192.0.2.55
sleep 2
if ip netns exec client nc -w2 -s 192.0.2.55 -z 192.0.2.1 2244; then exit 1; fi
fail2ban-client set sshd unbanip 192.0.2.55
sleep 2
ip netns exec client nc -w3 -s 192.0.2.55 -z 192.0.2.1 2244
echo RP01-SSH-ACTION
nc -l 0.0.0.0 7557 &
pid=$!
sleep 1
if secure_genieacs_nbi;then exit 1;fi
kill "$pid"
wait "$pid" || true
echo RP01-NBI
ufw allow 1812/udp
if configure_ufw;then exit 1;fi
ufw --force delete allow 1812/udp
configure_ufw
echo RP01-RECOVERED
# Keep the previous operator policy intact, including on a failed rerun.
echo '# operator change' >> "$jail"
if install_fail2ban; then exit 1; fi
grep -qx '# operator change' "$jail"
rm "$jail"
fail2ban-client reload
fail2ban-client status sshd >/dev/null
verify_ssh_action 2244
[[ $(iptables -S ufw-user-input) = "$before" ]]
ip netns exec client nc -w3 -s 192.0.2.55 -z 192.0.2.1 2244
echo RP01-PASS
