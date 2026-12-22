#!/bin/bash
# Prepare Debian packages on the hosted runner. Boot and test the real Debian
# kernel with systemd in QEMU; neither boot uses SSH, DHCP or a network device.
set -Eeuo pipefail
umask 022
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${GITHUB_REPOSITORY:-} == salehbinamrat/Hadramout-RadiusPlus && $EUID != 0 &&
   $PWD == "${GITHUB_WORKSPACE:?}" && $(git rev-parse HEAD) == "${GITHUB_SHA:?}" ]] || exit 2
case ${1:-} in 12) suite=bookworm ;; 13) suite=trixie ;; *) exit 2 ;; esac
dir=${RUNNER_TEMP:?}/phase5a
cd "$dir"
test -s payload.tar
name="phase5a-${GITHUB_RUN_ID:?}-$1"
image="debian:$suite-slim"
docker pull "$image"
docker image inspect "$image" --format '{{index .RepoDigests 0}}' | tee source-image
docker create -i --name "$name" "$image" /bin/bash -se >/dev/null
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker start -ai "$name" <<'INSTALL'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=4 -o APT::Update::Error-Mode=any update -qq
apt-get -o Acquire::Retries=4 install -y -qq --no-install-recommends \
  systemd-sysv udev kmod initramfs-tools linux-image-cloud-amd64 \
  mariadb-server mariadb-client git redis-server redis-tools nginx freeradius freeradius-utils curl openssl ca-certificates \
  python3 procps util-linux iproute2 sudo passwd hostname tzdata bash coreutils gzip tar >/dev/null
printf 'MODULES=most\nRESUME=none\n' >/etc/initramfs-tools/conf.d/phase5a
printf 'virtio_pci\nvirtio_blk\next4\n' >>/etc/initramfs-tools/modules
kernel=$(ls /lib/modules | head -1)
test -s "/boot/vmlinuz-$kernel"
if [[ -s /boot/initrd.img-$kernel ]]; then
  update-initramfs -u -k "$kernel"
else
  update-initramfs -c -k "$kernel"
fi
test -s "/boot/initrd.img-$kernel"
test -d /var/lib/mysql/mysql
test -x /sbin/init
test -f /etc/freeradius/3.0/mods-config/files/authorize
echo radiusplus-5a >/etc/hostname
printf '/dev/vda / ext4 defaults 0 1\n' >/etc/fstab
: >/etc/machine-id
rm -f /var/lib/dbus/machine-id /usr/sbin/policy-rc.d
rm -rf /var/lib/apt/lists/*
printf '%s\n' "$kernel" >/boot/phase5a-release
INSTALL
[[ $(docker inspect --format '{{.State.ExitCode}}' "$name") == 0 ]]
mkdir root app
docker export "$name" | sudo tar --numeric-owner --same-owner -xpf - -C root
docker rm "$name" >/dev/null
trap - EXIT
sudo rm -f root/.dockerenv root/etc/hosts root/etc/hostname root/etc/resolv.conf
echo radiusplus-5a | sudo tee root/etc/hostname >/dev/null
printf '127.0.0.1 localhost radiusplus-5a\n::1 localhost\n' | sudo tee root/etc/hosts >/dev/null
sudo touch root/etc/resolv.conf
kernel=$(cat root/boot/phase5a-release)
[[ "$kernel" =~ ^[a-zA-Z0-9.+~-]+$ ]]
sudo install -m644 "root/boot/vmlinuz-$kernel" kernel
sudo install -m644 "root/boot/initrd.img-$kernel" initrd
echo "Debian $1 kernel $kernel"
sha256sum kernel initrd
# Extract the CI build as the runner, never as host root.
tar -xf payload.tar -C app
rm payload.tar
[[ $(cat app/tools/revision) == "$GITHUB_SHA" ]]
sudo mkdir -p root/var/www
sudo mv app root/var/www/salfanet-radius
for part in install offline; do
  unit="phase5a-$part.service"
  sudo tee "root/etc/systemd/system/$unit" >/dev/null <<UNIT
[Unit]
Description=RadiusPlus 5A $part
ConditionKernelCommandLine=phase5a=$part
After=local-fs.target nginx.service mariadb.service freeradius.service pm2-salfanet.service
[Service]
Type=oneshot
WorkingDirectory=/var/www/salfanet-radius
ExecStart=/bin/bash scripts/phase5a/guest.sh $part $1 $GITHUB_SHA
StandardOutput=tty
StandardError=inherit
TTYPath=/dev/ttyS0
TimeoutStartSec=780
ExecStopPost=/usr/bin/systemctl --no-block poweroff
[Install]
WantedBy=multi-user.target
UNIT
  sudo mkdir -p root/etc/systemd/system/multi-user.target.wants
  sudo ln -s "../$unit" "root/etc/systemd/system/multi-user.target.wants/$unit"
done
truncate -s 12G guest.raw
sudo mkfs.ext4 -q -F -m 0 -L phase5a -d "$dir/root" "$dir/guest.raw"
test -w guest.raw
# Delete only the exported temporary Debian staging tree.
sudo rm -rf -- "$dir/root"
