#!/bin/bash
# Both boots are offline. Only read the guest disk after the emulator exits.
set -Eeuo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${GITHUB_REPOSITORY:-} == salehbinamrat/Hadramout-RadiusPlus && $EUID != 0 &&
   $PWD == "${GITHUB_WORKSPACE:?}" && $(git rev-parse HEAD) == "${GITHUB_SHA:?}" &&
   ${1:-} =~ ^1[23]$ && ${2:-} =~ ^(install|offline)$ ]] || exit 2
repo=$PWD
major=$1
stage=$2
cd "${RUNNER_TEMP:?}/phase5a"
[[ -s kernel && -s initrd && -w guest.raw && ! -e $stage.console ]]
if [[ $stage == offline ]]; then test -s first; else test ! -e first; fi
report_progress() {
  # Fixed labels only. Never upload the console, database or complete VM.
  tr -d '\r' <"$stage.console" |
    grep -E '^(CHECK [a-z0-9_-]{1,55}|FAIL [a-z0-9_-]{1,40} [0-9]{1,5}|FAIL phase5a login at [ /a-zA-Z0-9_-]{1,100}|Database drill failed at [a-z-]+|PASS phase5a login [a-z]+)$' || true
  grep -aoE 'Kernel panic|Unable to mount root|Failed to start [a-zA-Z0-9_-]+|Timed out waiting for device|Permission denied|No such file or directory|Cannot find module|command not found|not found in|Read-only file system|Segmentation fault|Illegal instruction|[A-Z_]+_ERROR|P[0-9]{4}' "$stage.console" | sort -u | head -25 || true
}
echo "Debian $major phase=$stage software emulation, no NIC"
# The root filesystem, kernel and initrd are from the same Debian release.
# Bypass firmware and the bootloader deliberately; USB boot is a field test.
qemu-system-x86_64 -accel tcg,thread=single -cpu max -m 4096 -smp 2 \
  -nodefaults -display none -monitor none -nic none -no-reboot \
  -smbios type=1,serial=RADIUSPLUS-5A -serial "file:$stage.console" \
  -kernel kernel -initrd initrd -device virtio-rng-pci \
  -append "root=/dev/vda rw rootfstype=ext4 rootwait console=ttyS0,115200 quiet loglevel=3 systemd.show_status=0 systemd.mask=serial-getty@ttyS0.service phase5a=$stage" \
  -drive file=guest.raw,if=virtio,format=raw &
pid=$!
trap 'if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; fi' EXIT
sleep 2
if ! kill -0 "$pid" 2>/dev/null; then wait "$pid" || true; exit 1; fi
while kill -0 "$pid" 2>/dev/null; do
  if (( SECONDS>880 )); then report_progress; echo 'Guest did not shut down'; exit 1; fi
  if (( SECONDS>150 )) && ! grep -aq 'CHECK ' "$stage.console"; then
    report_progress; echo 'Guest startup did not reach the service'; exit 1
  fi
  sleep 3
done
wait "$pid"
pid=
report_progress
read_guest() {
  debugfs -R "cat /var/lib/phase5a/$1" guest.raw 2>/dev/null
}
echo "Guest powered down after ${SECONDS}s"
if [[ $stage == install ]]; then
  read_guest first >first
  grep -Eq '^[0-9a-f-]{36}$' first
  [[ $(read_guest installed) == "$GITHUB_SHA" ]]
else
  read_guest offline.json >result.json
  if [[ ! -s result.json ]]; then
    checkpoint=$(tr -d '\r' <"$stage.console" | grep -E '^(CHECK [a-z0-9_-]{1,55}|FAIL [a-z0-9_-]{1,40} [0-9]{1,5})$' | tail -1 || true)
    echo "::error::Missing offline report. Last verified lab marker ${checkpoint:-unknown}"
    exit 1
  fi
  node "$repo/scripts/phase5a/report.mjs" result.json "$GITHUB_SHA" "$major" "$(cat first)" > "$RUNNER_TEMP/phase5a-report.json"
  cat "$RUNNER_TEMP/phase5a-report.json"
fi
