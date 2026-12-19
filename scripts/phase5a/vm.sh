#!/bin/bash
# Only the disposable guest is powered down. The runner is not an install target.
set -Eeuo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${GITHUB_REPOSITORY:-} == salehbinamrat/Hadramout-RadiusPlus && $EUID != 0 &&
   $PWD == "${GITHUB_WORKSPACE:?}" && $(git rev-parse HEAD) == "${GITHUB_SHA:?}" ]] || exit 2
case ${1:-} in 12) suite=bookworm ;; 13) suite=trixie ;; *) exit 2 ;; esac
major=$1
repo=$PWD
source frontend/vps-install/safe-update/lab-guest-readiness.sh
cd "${RUNNER_TEMP:?}/phase5a"
test -s payload.tar
pid=
cleanup() {
  if [[ -n $pid ]] && kill -0 "$pid" 2>/dev/null; then kill "$pid" 2>/dev/null || true; fi
  rm -f key key.pub
}
trap cleanup EXIT
trap 'echo "VM failed at line $LINENO (Debian $major)" >&2' ERR
base="https://cloud.debian.org/images/cloud/$suite/latest"
img="debian-$major-generic-amd64.qcow2"
for file in SHA512SUMS "$img"; do
  curl --proto '=https' --proto-redir '=https' --fail --show-error --silent -L \
       --retry 4 --max-time 480 "$base/$file" -o "$file"
done
awk -v n="$img" '$2==n || $2=="*"n {print}' SHA512SUMS > image.sha512
[[ $(wc -l <image.sha512) == 1 ]]
sha512sum -c image.sha512
cat image.sha512
qemu-img create -q -f qcow2 -F qcow2 -b "$PWD/$img" guest.qcow2
qemu-img resize -q guest.qcow2 24G
ssh-keygen -q -t ed25519 -N '' -f key
cat >user-data <<EOF
#cloud-config
hostname: radiusplus-5a
manage_etc_hosts: true
users:
  - name: laboperator
    shell: /bin/bash
    sudo: ALL=(ALL) NOPASSWD:ALL
    lock_passwd: true
    ssh_authorized_keys:
      - $(cat key.pub)
ssh_pwauth: false
disable_root: true
EOF
printf 'instance-id: radiusplus-5a\nlocal-hostname: radiusplus-5a\n' >meta-data
cloud-localds seed.img user-data meta-data
# Use software emulation on hosted runners. Being able to open /dev/kvm
# from a Python process did not guarantee the QEMU process could use it.
accel=(-accel tcg,thread=single -cpu max)
boot() {
  local stage=$1
  shift
  echo "Debian $major stage=$stage accelerator=${accel[1]} elapsed=${SECONDS}s"
  qemu-system-x86_64 "${accel[@]}" -m 4096 -smp 2 -display none -monitor none -no-reboot \
    -smbios type=1,serial=RADIUSPLUS-5A -serial "file:$stage.console" -serial "file:$stage.report" \
    -drive file=guest.qcow2,if=virtio,format=qcow2 \
    -drive file=seed.img,media=cdrom,readonly=on,format=raw "$@" &
  pid=$!
  sleep 2
  if ! kill -0 "$pid" 2>/dev/null; then
    wait "$pid" || true
    pid=
    echo "QEMU stopped before $stage was ready." >&2
    return 1
  fi
}
wait_off() {
  local limit=$((SECONDS+$1))
  while kill -0 "$pid" 2>/dev/null; do
    if (( SECONDS >= limit )); then echo "Guest shutdown timeout" >&2; return 1; fi
    sleep 2
  done
  wait "$pid"
  pid=
}
boot setup -nic user,model=virtio-net-pci,ipv6=off,hostfwd=tcp:127.0.0.1:22227-:22 \
  -drive file=payload.tar,if=none,format=raw,readonly=on,id=payload \
  -device virtio-blk-pci,drive=payload,serial=phase5a
guest() {
  ssh -o ConnectTimeout=5 -o BatchMode=yes -o StrictHostKeyChecking=accept-new \
    -o "UserKnownHostsFile=$PWD/known_hosts" -o IdentitiesOnly=yes -i key \
    -p 22227 laboperator@127.0.0.1 "$@"
}
first=$(wait_guest_ready "" 240)
wait_cloud_init_ready
echo "First boot $first. Installing candidate $GITHUB_SHA on Debian $major."
guest 'sudo -n bash -se' <<'SETUP'
set -euo pipefail
[[ $(hostname) == radiusplus-5a && $(cat /sys/class/dmi/id/product_serial) == RADIUSPLUS-5A ]]
app=/var/www/salfanet-radius
[[ ! -e $app && -b /dev/disk/by-id/virtio-phase5a ]]
mkdir -p "$app"
tar --no-same-owner -xf /dev/disk/by-id/virtio-phase5a -C "$app"
SETUP
guest "cd /var/www/salfanet-radius && sudo -n bash scripts/phase5a/guest.sh install $major $GITHUB_SHA"
# Schedule a clean power-off after SSH returns. Reopen the same root disk without
# the app bundle and without a NIC. Read the result only from the second serial port.
guest 'sudo -n systemd-run --on-active=3s /usr/bin/systemctl poweroff'
wait_off 180
boot offline -nic none
wait_off 900
# Never echo arbitrary guest data in workflow commands or upload guest logs.
tr -d '\r' <offline.report | grep -E '^FAIL phase5a login at [ /a-z0-9_-]{1,100}$|^CHECK [a-z0-9_-]{1,40}$|^FAIL [a-z0-9_-]{1,40} [0-9]{1,5}$' || true
tr -d '\r' <offline.report | sed -n 's/^RESULT //p' > result.json
node "$repo/scripts/phase5a/report.mjs" result.json "$GITHUB_SHA" "$major" "$first" > "$RUNNER_TEMP/phase5a-report.json"
cat "$RUNNER_TEMP/phase5a-report.json"
