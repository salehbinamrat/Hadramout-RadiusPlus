#!/bin/bash
# Local MariaDB only. Restore into a separate, network-disabled instance.
set -euo pipefail
umask 077
[ "$(id -u)" = 0 ] && [ "$#" = 3 ] || exit 2
db=$1
out=$2
scratch=$3
[[ "$db" =~ ^[A-Za-z0-9_]+$ ]] || exit 2
[ -d "$out" ] && [ ! -e "$out/database.sql" ] && [ ! -e "$scratch" ] || exit 2
[ "$(stat -c %u "$out")" = 0 ] || exit 2
main=(mariadb --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot --batch --skip-column-names)
# All application base tables must support a transaction-consistent dump.
count=$("${main[@]}" --execute="SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$db' AND table_type='BASE TABLE'")
nontransactional=$("${main[@]}" --execute="SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$db' AND table_type='BASE TABLE' AND engine <> 'InnoDB'")
[[ "$count" =~ ^[0-9]+$ ]] && [ "$count" -gt 0 ] && [ "$nontransactional" = 0 ] || exit 1
mariadb-dump --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot \
  --single-transaction --quick --skip-lock-tables --routines --events --triggers --hex-blob "$db" >"$out/database.sql"
[ -s "$out/database.sql" ] || exit 1
mkdir -m 700 "$scratch"
chown mysql:mysql "$scratch"
pid=
cleanup() {
  if [ -n "$pid" ]; then
    mariadb-admin --no-defaults --protocol=socket --socket="$scratch/mysql.sock" -uroot shutdown >/dev/null 2>&1 || kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  # Only the newly created verification instance, never the backup or previous release.
  rm -rf -- "$scratch"
}
trap cleanup EXIT
mariadb-install-db --no-defaults --user=mysql --datadir="$scratch/data" --auth-root-authentication-method=normal --skip-test-db >/dev/null
mariadbd --no-defaults --user=mysql --datadir="$scratch/data" --socket="$scratch/mysql.sock" \
  --pid-file="$scratch/mysql.pid" --skip-networking --event-scheduler=OFF --local-infile=0 --log-error="$scratch/restore.log" >/dev/null 2>&1 &
pid=$!
restore=(mariadb --no-defaults --protocol=socket --socket="$scratch/mysql.sock" -uroot --batch --skip-column-names)
ready=false
for i in $(seq 1 60); do
  if "${restore[@]}" --execute='SELECT 1' >/dev/null 2>&1; then ready=true;break;fi
  kill -0 "$pid" 2>/dev/null || exit 1
  sleep 1
done
[ "$ready" = true ]
"${restore[@]}" --execute="CREATE DATABASE \`$db\`"
"${restore[@]}" "$db" <"$out/database.sql"
restored=$("${restore[@]}" --execute="SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$db' AND table_type='BASE TABLE'")
[ "$restored" = "$count" ]
trigger_sql="SELECT TRIGGER_NAME,EVENT_MANIPULATION,EVENT_OBJECT_TABLE,ACTION_TIMING FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='$db' ORDER BY TRIGGER_NAME"
"${main[@]}" --execute="$trigger_sql" >"$out/triggers.source"
"${restore[@]}" --execute="$trigger_sql" >"$out/triggers.restored"
cmp -s "$out/triggers.source" "$out/triggers.restored" || exit 1
# Rehearse the exact five additive tables only on the isolated restored copy.
if [ -e "$out/airmax.sql" ]; then
  [ -f "$out/airmax.sql" ] && [ ! -L "$out/airmax.sql" ] && [ "$(stat -c %u "$out/airmax.sql")" = 0 ] || exit 1
  (cd "$out"; printf '%s  airmax.sql\n' 16bda22a367aeb3830f4959836d9489ba04cdd74ea78a055215ce90363931c7f | sha256sum -c - >/dev/null)
  "${restore[@]}" "$db" <"$out/airmax.sql"
  expanded=$("${restore[@]}" --execute="SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$db' AND table_type='BASE TABLE'")
  [ "$expanded" -eq "$((count+5))" ]
  "${restore[@]}" --execute="$trigger_sql" >"$out/triggers.expanded"
  cmp -s "$out/triggers.source" "$out/triggers.expanded"
  printf '%s\n' "$expanded" >"$out/database-expanded-tables"
fi
mariadb-check --no-defaults --protocol=socket --socket="$scratch/mysql.sock" -uroot --check "$db" >/dev/null
(cd "$out" && sha256sum database.sql > database.sha256 && sha256sum -c database.sha256 >/dev/null)
printf '%s\n' "$restored" >"$out/database-restored-tables"
