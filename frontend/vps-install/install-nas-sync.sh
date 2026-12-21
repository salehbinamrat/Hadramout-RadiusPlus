#!/bin/bash
# Run from an administrator-owned copy, never via the web account.
set -euo pipefail
user=${1:-salfanet}
[[ $EUID == 0 && $user =~ ^[a-z_][a-z0-9_-]*$ ]]
uid=$(id -u "$user")
[[ $uid != 0 ]]
id freerad >/dev/null
command -v visudo >/dev/null
dir=$(dirname "$(realpath "$0")")
target=/usr/local/sbin/hadramout-nas-sync
temp=$(mktemp)
trap 'unlink "$temp"' EXIT
printf '%s ALL=(root) NOPASSWD: %s ""\n' "$user" "$target" >"$temp"
visudo -cf "$temp"
install -o root -g root -m 0755 "$dir/hadramout-nas-sync.py" "$target"
install -o root -g root -m 0440 "$temp" /etc/sudoers.d/hadramout-nas-sync
