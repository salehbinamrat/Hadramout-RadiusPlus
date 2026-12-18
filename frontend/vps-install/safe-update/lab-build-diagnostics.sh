#!/bin/bash
# CI guest only. No diagnostic data is exported from any production server.
set -Eeuo pipefail
umask 077
[ "$(id -u)" = 0 ] && [ "$(hostname)" = hadramout-reboot-lab ] && [ -f /opt/hadramout-reboot-fixture/isolated-guest ] || exit 2
tool=/opt/hadramout-reboot-fixture
dir=/home/labapp/.hadramout-build-diagnostics
case "${1:-}" in
setup)
  [ ! -e /usr/local/bin/pnpm.lab-real ] && [ -L /usr/local/bin/pnpm ]
  # Native optional addons previously lacked a C/C++ compiler.
  runuser -u labapp -- bash -ec 'd=$(mktemp -d);trap "rm -rf -- \"$d\"" EXIT;printf "int main(){return 0;}\n" >"$d/main.cpp";g++ "$d/main.cpp" -o "$d/check";"$d/check";gcc --version >/dev/null;make --version >/dev/null;python3 --version >/dev/null'
  echo 'PASS: unprivileged native compiler and build tools work.'
  # Bound memory-pressure mitigation in the disposable VM; never change host.
  if [ "$(swapon --noheadings --show=NAME | wc -l)" = 0 ];then
    [ ! -e /var/lib/hadramout-lab.swap ]
    [ "$(df -Pk /var/lib | awk 'NR==2{print $4}')" -ge 8388608 ]
    fallocate -l 2G /var/lib/hadramout-lab.swap
    chmod 600 /var/lib/hadramout-lab.swap
    mkswap /var/lib/hadramout-lab.swap >/dev/null
    swapon /var/lib/hadramout-lab.swap
    # Reboot recovery occurs before the full worker; keep swap across that reboot.
    printf '/var/lib/hadramout-lab.swap none swap sw 0 0\n' >>/etc/fstab
  fi
  swapon --show=SIZE --noheadings
  install -d -m 700 -o labapp -g labapp "$dir"
  mv -T /usr/local/bin/pnpm /usr/local/bin/pnpm.lab-real
  install -m 755 "$tool/lab-pnpm-wrapper.sh" /usr/local/bin/pnpm
  expected=$(runuser -u labapp -- /usr/local/bin/pnpm.lab-real --version)
  [[ "$expected" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
  [ "$(runuser -u labapp -- /usr/local/bin/pnpm --version)" = "$expected" ]
  [ "$(runuser -u labapp -- /usr/local/bin/pnpm -v)" = "$expected" ]
  echo "PASS: wrapped pnpm preserves real version stdout ($expected) before application build."
  ;;
report)
  # Output controlled labels and diagnostic categories, not raw command output,
  # environment, tokens, credentials or database contents.
  if [ -f "$dir/summary" ];then runuser -u labapp -- tail -n 30 "$dir/summary";fi
  shopt -s nullglob
  for log in "$dir"/*.log;do
    name=$(basename "$log")
    [[ "$name" =~ ^(stage|installed|other)-[a-z-]+-[A-Za-z0-9]+\.log$ ]] || continue
    printf 'diagnostic %s: ' "$name"
    # These categories are deliberately narrow. The underlying output is not published.
    found=false
    for pattern in 'heap out of memory|allocation failed|out of memory' 'SIGTRAP|Trace/breakpoint trap|Fatal error|FATAL ERROR' 'ENOSPC|no space left on device' 'ETIMEDOUT|ECONNRESET|EAI_AGAIN|ERR_PNPM_FETCH' 'gyp ERR|Unable to detect compiler|g\+\+: No such file' 'P1001|P1012|P300|schema drift' 'ELIFECYCLE|ERR_PNPM' 'Killed|SIGKILL';do
      if runuser -u labapp -- grep -Eiq "$pattern" "$log";then printf '[%s] ' "$pattern";found=true;fi
    done
    if ! "$found";then printf '[unclassified]';fi
    printf '\n'
  done
  # Do not print report contents (may contain environment and synthetic credentials).
  reports=("$dir"/report.*.json)
  printf 'Node fatal report count: %s\n' "${#reports[@]}"
  free -m
  df -Pk /var/www /var/lib/hadramout-update
  journalctl -k -n 300 --no-pager | grep -Ei 'oom-kill|out of memory|killed process|trap int3' | tail -n 10 || true
  ;;
*) exit 2;;
esac
