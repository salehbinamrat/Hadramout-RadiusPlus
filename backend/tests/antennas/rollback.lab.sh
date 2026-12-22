#!/bin/bash
# Disposable, empty MariaDB 11.4 container only. Never connect to a configured server.
set -euo pipefail
cd "$(dirname "$0")/../../.."
name="antenna-rehearsal-$$"
docker run --rm --name "$name" --network none -e MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1 -d mariadb:11.4 >/dev/null
trap 'docker stop "$name" >/dev/null' EXIT
for ((i=0;i<45;i++)); do
  docker exec "$name" healthcheck.sh --connect --innodb_initialized 2>/dev/null && docker exec "$name" sh -c 'test "$(cat /proc/1/comm)" = mariadbd' && break
  sleep 1
done
docker exec "$name" mariadb --protocol socket -e 'CREATE DATABASE rehearsal CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
sql() { docker exec -i "$name" mariadb --protocol socket -BN rehearsal "$@"; }
files=(backend/prisma/migrations/*/migration.sql)
[[ ${#files[@]} == 26 && ${files[25]} == *20261222000100_radius_evidence* && ${files[24]} == *20261220013000_airmax_monitoring* ]]
for file in "${files[@]:0:24}"; do sql < "$file"; done
sql -e "INSERT INTO radreply (username,attribute,value) VALUES ('lab','Session-Timeout','1800')"
before=$(sql -e 'SHOW TABLES')
# Exercise the same dump, isolated import, pinned SQL and trigger comparison
# as the supervisor, on the disposable pre-expansion schema only.
docker exec "$name" mkdir -m 700 /lab-backup
docker exec -i "$name" sh -c 'cat >/lab-backup/airmax.sql' < "${files[24]}"
docker exec -i "$name" bash -s -- rehearsal /lab-backup /lab-restore <frontend/vps-install/safe-update/db-backup-verify.sh
docker exec "$name" bash -ec '[[ $(cat /lab-backup/database-expanded-tables) -eq $(( $(cat /lab-backup/database-restored-tables) + 5 )) ]]'
[[ $(sql -e 'SHOW TABLES') == "$before" ]]
echo 'PASS supervisor verified backup and additive rehearsal before live fixture change'
verify() {
  [[ $(sql -e "SELECT value FROM radreply WHERE username='lab'") == 1800 ]]
  [[ $(sql -e 'SHOW TABLES' | grep -c '^antenna_' || true) == "$1" ]]
}
sql < "${files[24]}"
verify 5
sql -e 'DROP TABLE antenna_events, antenna_hours, antenna_samples, antenna_snapshots; DROP TABLE antenna_nodes'
verify 0
[[ $(sql -e 'SHOW TABLES') == "$before" ]]
sql < "${files[24]}"
verify 5
echo 'PASS isolated SQL 24 → 25 → 24 → 25 and original radreply fixture'

# Roll back the new empty overlay only, without dropping existing service data.
before26=$(sql -e 'SHOW TABLES')
sql < "${files[25]}"
verify 5
[[ $(sql -e 'SHOW TABLES' | grep -Ec '^(radius_attempts|voucher_radius_grants)$') == 2 ]]
sql -e 'DROP TABLE radius_attempts, voucher_radius_grants; DROP INDEX radius_ip_alias ON nas; DROP INDEX radius_acct_recent ON radacct'
[[ $(sql -e 'SHOW TABLES') == "$before26" ]]
sql < "${files[25]}"
verify 5
echo 'PASS isolated SQL 25 → 26 → 25 → 26 and original fixtures'
