#!/bin/bash
set -Eeuo pipefail
source "$(dirname "$0")/lab-guest-readiness.sh"
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
a=11111111-1111-1111-1111-111111111111
b=22222222-2222-2222-2222-222222222222
sleep(){ :; }
guest(){
  local n
  n=$(cat "$d/count");n=$((n+1));printf '%s\n' "$n" >"$d/count"
  case "$n" in
    1) printf '%s\n' "$a";;
    2) printf '%s\n' "$b";;
    3) return 255;;
    4|5) printf '%s\n' "$b";;
    *) return 1;;
  esac
}
echo 0 >"$d/count"
[ "$(wait_guest_ready "$a" 5)" = "$b" ]
[ "$(cat "$d/count")" = 5 ]
echo 0 >"$d/count"
if wait_guest_ready "$a" 4;then exit 1;fi
guest(){ local n;n=$(cat "$d/count");n=$((n+1));echo "$n" >"$d/count"; [ "$n" -ge 3 ]; }
echo 0 >"$d/count"
wait_cloud_init_ready
[ "$(cat "$d/count")" = 3 ]
echo 'PASS: new boot identity requires two consecutive successful probes; transient SSH loss resets readiness; cloud-init read-only readiness is retried.'

# Regression: exercise the actual shared dispatch functions, not source-text grep/eval.
runner="$(dirname "$0")/debian-vm-reboot-test.sh"
bash -n "$runner"
bash -n "$(dirname "$0")/debian-vm-full-worker-guest.sh"
bash -n "$(dirname "$0")/debian-vm-panel-update-guest.sh"
service_guest(){ printf 'setup=%s\n' "$1"; }
guest(){ printf 'guest=%s\n' "$1"; }
for scenario in legacy current-host independent-reboot independent-full independent-current canonical-full canonical-current; do
  for accel_mode in tcg kvm; do
    case "$scenario" in
      legacy) expected_setup=setup ;;
      current-host) expected_setup=setup-current ;;
      independent-reboot|independent-full|canonical-full) expected_setup=setup-independent ;;
      independent-current|canonical-current) expected_setup=setup-independent-current ;;
    esac
    [ "$(vm_setup_runtime "$scenario")" = "setup=$expected_setup" ]
    if [ "$scenario" = independent-reboot ]; then
      for phase in bootstrap panel; do
        if vm_run_upgrade_phase "$scenario" "$phase" >"$d/dispatch"; then exit 1; fi
        [ ! -s "$d/dispatch" ]
      done
    else
      [ "$(vm_run_upgrade_phase "$scenario" bootstrap)" = "guest=sudo bash /opt/hadramout-reboot-fixture/debian-vm-full-worker-guest.sh $scenario" ]
      [ "$(vm_run_upgrade_phase "$scenario" panel)" = "guest=sudo bash /opt/hadramout-reboot-fixture/debian-vm-panel-update-guest.sh $scenario" ]
    fi
  done
done
if vm_setup_runtime unknown >"$d/dispatch"; then exit 1; fi
[ ! -s "$d/dispatch" ]
if vm_run_upgrade_phase unknown panel >"$d/dispatch"; then exit 1; fi
[ ! -s "$d/dispatch" ]
if vm_run_upgrade_phase legacy unknown >"$d/dispatch"; then exit 1; fi
[ ! -s "$d/dispatch" ]
# Verify the actual runner calls the shared functions; no alternate dispatch.
grep -Fx 'vm_setup_runtime "$upgrade_scenario"' "$runner" >/dev/null
grep -Fx 'vm_run_upgrade_phase "$upgrade_scenario" bootstrap' "$runner" >/dev/null
grep -Fx 'vm_run_upgrade_phase "$upgrade_scenario" panel' "$runner" >/dev/null
echo 'PASS: actual scenario dispatch independent of KVM/TCG; recovery-only and unknown inputs cannot request upgrades.'
