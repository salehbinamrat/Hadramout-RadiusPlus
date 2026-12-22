#!/bin/bash
# Parse the pinned RADIUS site in a disposable Debian directory only.
# Do not replace the system site, start a listener or use a real SQL account.
set -euo pipefail
umask 077
[[ $EUID == 0 && -f /.dockerenv && -f /etc/debian_version ]]
[[ ${V24_DISPOSABLE_DB:-} == yes && ! -e /var/www/salfanet-radius ]]
base=backend/freeradius-config
cmp "$base/sites-available/default" "$base/sites-enabled/default"
cmp "$base/mods-available/rest" "$base/mods-enabled/rest"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
chmod 711 "$work"
cp -a /etc/freeradius/3.0 "$work/raddb"
dir="$work/raddb"
for item in sites-available/default mods-available/sql mods-available/rest; do
  [[ -f "$dir/$item" && $(realpath "$dir/$item") == "$dir/$item" ]]
done
[[ $(realpath "$dir/sites-enabled/default") == "$dir/sites-available/default" ]]
cat "$base/sites-enabled/default" > "$dir/sites-available/default"
cat "$base/mods-available/rest" > "$dir/mods-available/rest"
sed -E 's/^(\s*(login|password|radius_db) = ).*/\1"fixture_only"/;s/^(\s*server = ).*/\1"127.0.0.1"/' \
  "$base/mods-available/sql" > "$dir/mods-available/sql"
for mod in rest sql; do
  dest="$dir/mods-enabled/$mod"
  if [[ ! -e "$dest" ]]; then ln -s "../mods-available/$mod" "$dest"; fi
  [[ $(realpath "$dest") == "$dir/mods-available/$mod" ]]
done
# Debug output can include expansion values, never stream it into the CI log.
if ! freeradius -XC -d "$dir" >"$work/check" 2>&1; then
  echo 'Isolated FreeRADIUS configuration check failed' >&2
  exit 1
fi
grep -q 'Configuration appears to be OK' "$work/check"
echo 'PASS: parsed isolated FreeRADIUS site with SQL and REST'
