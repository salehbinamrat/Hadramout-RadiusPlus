#!/bin/bash
# Dedicated MariaDB maintenance rehearsal inside the disposable Debian runtime.
# The running apps and the separate build-switch fixture keep their original DB.
set -Eeuo pipefail
umask 077
[[ $# = 2 && $EUID = 0 && -f /etc/debian_version ]] || exit 2
[[ ${GITHUB_ACTIONS:-} = true && ${GITHUB_REPOSITORY:-} = salehbinamrat/Hadramout-RadiusPlus ]] || exit 2
[[ ! -e /var/www/salfanet-radius && $(ps -p 1 -o comm=) != systemd ]] || exit 2
[[ -d .git && $(pwd -P) = "$(realpath "${GITHUB_WORKSPACE:?}")" ]] || exit 2
[[ $(git rev-parse HEAD) = "${GITHUB_SHA:?}" && $1 = aca57e0bfa2b108edb16fb09172c85d16fb10c08 ]] || exit 2
[[ -d $2 && ! -L $2 && ${PM2_HOME:-} = "$2/pm2" && $(stat -c %u "$2") = 0 ]] || exit 2
[[ ${DATABASE_URL:-} = mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime ]] || exit 2
readonly baseline=$1 scratch=$2
readonly db=hadramout_maintenance_lab
readonly base_dir="$scratch/maintenance-base" backup="$scratch/maintenance-backup"
readonly socket=/run/mysqld/mysqld.sock
[[ -S $socket ]] || exit 2
export DATABASE_URL="${DATABASE_URL%/*}/$db"
db_client=(mariadb --no-defaults --protocol=socket --socket="$socket" -uroot --batch --skip-column-names)
sql() { "${db_client[@]}" "$db" --execute="$1"; }
prisma() { pnpm --filter @salfanet/backend exec prisma "$@"; }
check_history() {
  sql "SELECT migration_name,checksum,IF(finished_at IS NULL,0,1),DATE_FORMAT(started_at,'%Y%m%d%H%i%s.%f')
       FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY started_at" |
    node deploy/check-migration-history.mjs "$1"
}

# Refuse reuse: the baseline must start with an empty, newly created database.
mkdir -m 700 "$base_dir" "$backup"
git archive "$baseline" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
node deploy/check-migration-history.mjs files
"${db_client[@]}" <<'SQL'
CREATE DATABASE hadramout_maintenance_lab;
GRANT ALL PRIVILEGES ON hadramout_maintenance_lab.* TO 'fixture'@'127.0.0.1';
SQL
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history 24.0.3
sql "INSERT INTO radreply (username,attribute,op,value)
       VALUES ('maintenance_lab','Reply-Message','=','retained');
     INSERT INTO radacct (acctsessionid,acctuniqueid,username,nasipaddress,acctstarttime,
       acctstoptime,acctinputoctets,acctsessiontime,calledstationid,callingstationid,acctterminatecause,framedipaddress)
       VALUES ('lab-01','maintenance-closed','maintenance_lab','192.0.2.10','2026-01-01 11:00:00',
       '2026-01-01 11:01:00',7200,60,'','','User-Request','192.0.2.11')"

# The verifier drops privileges to mysql for its isolated, network-disabled restore.
# Permit traversal of the runtime scratch parent only while that instance runs.
(
  original_mode=$(stat -c %a "$scratch")
  trap 'chmod "$original_mode" "$scratch"' EXIT
  chmod 711 "$scratch"
  bash frontend/vps-install/safe-update/db-backup-verify.sh "$db" "$backup" "$scratch/maintenance-verify"
)
(cd "$backup" && sha256sum -c database.sha256)
[[ $(cat "$backup/database-restored-tables") -gt 0 ]]

# Stop at the previous exact 12-migration schema first. The final step
# must leave both historical request data and customer records untouched.
readonly previous_schema=78d6daa887b8090c6356b57a42590b3aff2f21db
git merge-base --is-ancestor "$previous_schema" HEAD
git archive "$previous_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history phase05a
sql "INSERT INTO transaction_categories (id, name, type, updatedAt)
       VALUES ('lab-category','DEPOSIT_REQUEST','INCOME',UTC_TIMESTAMP(3));
     INSERT INTO transactions (id,categoryId,type,amount,description,reference,notes,updatedAt)
       VALUES ('txn-lab','lab-category','INCOME',10000,'historical','TOPUP-lab-1','{}',UTC_TIMESTAMP(3))"
readonly billing_schema=ff0cf02c8efa1523a7a1cd3206b7429ebfd4ee51
git merge-base --is-ancestor "$billing_schema" HEAD
git archive "$billing_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history phase05b
[[ $(sql "SELECT COUNT(*) FROM topup_requests") = 0 ]]
sql "INSERT INTO topup_requests (id,pppoeUsername,requestedBy,amount,paymentMethod)
     VALUES ('sample-request','lab','lab',10000,'CASH')"
readonly inventory_schema=ca9d848c802ac3f322c400bc8d9f9f50019ea52a
git merge-base --is-ancestor "$inventory_schema" HEAD
git archive "$inventory_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history inventory
sql "INSERT INTO hotspot_profiles (id,name,updatedAt,costPrice,sellingPrice,speed,validityUnit,validityValue)
     VALUES ('lab-profile','lab-profile',UTC_TIMESTAMP(3),150,200,'1M/2M','DAYS',7);
     INSERT INTO hotspot_vouchers (id,code,profileId,updatedAt)
     VALUES ('lab-card','LabCode1','lab-profile',UTC_TIMESTAMP(3))"
readonly voucher_schema=49d6722f441e485ac7c170c4a7a58e2a95a5857d
git merge-base --is-ancestor "$voucher_schema" HEAD
git archive "$voucher_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history vouchers
sql "INSERT INTO starlink_terminals (id,name,site,updatedAt) VALUES ('lab-kit','Lab','Test',UTC_TIMESTAMP(3))"
readonly starlink_schema=5dbb114aab9573217eb64edfe6ab912a1b4d94f7
git merge-base --is-ancestor "$starlink_schema" HEAD
git archive "$starlink_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history starlink
readonly pause_schema=4f1d7b3fc5433d3e87f6bbdf575a5615853d432b
git merge-base --is-ancestor "$pause_schema" HEAD
git archive "$pause_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history pause
sql "INSERT INTO topup_requests (id,pppoeUsername,requestedBy,amount,paymentMethod,status,decidedBy,decidedAt)
     VALUES ('decided-request','lab','lab',12000,'CASH','FAILED','reviewer','2026-01-02 12:00:00')"
readonly topup_schema=d2be8bdd991988592dbe2d60f2495e73df95bc92
git merge-base --is-ancestor "$topup_schema" HEAD
git archive "$topup_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history topup
sql "INSERT INTO agents (id,name,phone,balance,updatedAt) VALUES ('distribution-fixture','fixture','fixture19',400,NOW())"
readonly distribution_schema=1bbaa0b63bca762080a2e65ca1f54af89ded9f0d
git merge-base --is-ancestor "$distribution_schema" HEAD
git archive "$distribution_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history distribution
readonly cash_schema=b7741fad7f18b479f7652cf2acbf354a3150e635
git merge-base --is-ancestor "$cash_schema" HEAD
git archive "$cash_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history cash
readonly credit_schema=5f556b488ae66ecd652ec667bd70ff8c274c0efe
git merge-base --is-ancestor "$credit_schema" HEAD
git archive "$credit_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history credit
readonly profiles_schema=0c69c86b51fd50a9460c1e0e7e7a2e4f08abd450
git merge-base --is-ancestor "$profiles_schema" HEAD
git archive "$profiles_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history profiles
readonly settlement_schema=56b1d133217282a1f5d2d5fece6bc3386af3c733
git merge-base --is-ancestor "$settlement_schema" HEAD
git archive "$settlement_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history settlement
prior_version=$(sql "SELECT sessionVersion FROM agents WHERE id='distribution-fixture'")
git archive 11e4043c9e985b92dc12839aa7002684101f3fa2 -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history login
readonly airmax_schema=c60217cb4ab1e3c437b05f38158b51ee8b970810
git merge-base --is-ancestor "$airmax_schema" HEAD
git archive "$airmax_schema" -- backend/prisma/schema.prisma backend/prisma/migrations | tar -xf - -C "$base_dir"
prisma migrate deploy --schema "$base_dir/backend/prisma/schema.prisma"
check_history airmax
[[ $(sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('radius_attempts','voucher_radius_grants')") = 0 ]]
prisma migrate deploy
check_history complete
[[ $(sql 'SELECT COUNT(*) FROM radius_attempts') = 0 ]]
[[ $(sql 'SELECT COUNT(*) FROM voucher_radius_grants') = 0 ]]
[[ $(sql "SELECT COUNT(*) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name='voucher_radius_grants' AND delete_rule='CASCADE'") = 2 ]]
[[ $(sql "SELECT COUNT(*) FROM antenna_nodes") = 0 ]]
ANTENNA_DISPOSABLE=yes node backend/tests/antennas/database.lab.mjs
[[ $(sql "SELECT COUNT(*) FROM antenna_nodes") = 0 ]]
[[ $(sql "SELECT sessionVersion FROM agents WHERE id='distribution-fixture'") = "$((prior_version + 1))" ]]
[[ $(sql 'SELECT COUNT(*) FROM agent_login_credentials') = 0 ]]
[[ $(sql "SELECT COUNT(*) FROM hotspot_profiles WHERE id='lab-profile' AND commissionBps IS NULL") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM agents WHERE id='distribution-fixture' AND creditUsed=0 AND creditLimit=0 AND parentShareBps=0 AND allowedProfileIds IS NULL AND printContact=0 AND creditReserved=0 AND balanceReserved=0 AND accrualPoint='ISSUE'") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM agents WHERE id='distribution-fixture' AND canSell=0") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM hotspot_vouchers WHERE id='lab-card' AND soldAt IS NULL") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM agents WHERE id='distribution-fixture' AND balance=400 AND parentAgentId IS NULL
          AND canIssue=1 AND canPrint=1 AND dailyIssueLimit IS NULL AND monthlyIssueLimit IS NULL") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM hotspot_vouchers WHERE id='lab-card' AND pausedAt IS NULL AND pauseRevision=0") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM starlink_terminals WHERE id='lab-kit' AND name='Lab' AND site='Test'
          AND routerId IS NULL AND areaId IS NULL AND wanPort IS NULL AND linkVersion=1") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM starlink_readings") = 0 ]]
[[ $(sql "SELECT COUNT(*) FROM voucher_code_history WHERE digest=SHA2('labcode1',256)") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM hotspot_vouchers WHERE code='LabCode1'") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM network_devices") = 0 ]]
[[ $(sql "SELECT COUNT(*) FROM topup_requests WHERE id='sample-request' AND status='PENDING' AND amount=10000
          AND requestKey IS NULL AND requestHash IS NULL") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM topup_requests WHERE id='decided-request' AND status='FAILED' AND amount=12000
          AND decidedBy='reviewer' AND decidedAt='2026-01-02 12:00:00' AND requestKey IS NULL AND requestHash IS NULL") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM transactions WHERE id='txn-lab' AND amount=10000 AND notes='{}' AND reference='TOPUP-lab-1'") = 1 ]]
prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
[[ $(sql "SELECT COUNT(*) FROM radreply WHERE username='maintenance_lab' AND attribute='Reply-Message' AND value='retained'") = 1 ]]
[[ $(sql "SELECT COUNT(*) FROM information_schema.TRIGGERS
          WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE='radacct' AND ACTION_TIMING='BEFORE'
          AND EVENT_MANIPULATION='UPDATE' AND TRIGGER_NAME IN ('hadramout_radacct_counters','hadramout_radacct_closed_start')") = 2 ]]

# Replay a delayed Start on the old closed identity. Both triggers must still act.
sql "UPDATE radacct SET acctstarttime='2026-01-01 11:02:00',acctstoptime=NULL,acctinputoctets=1,acctsessiontime=1
     WHERE acctuniqueid='maintenance-closed'"
[[ $(sql "SELECT COUNT(*) FROM radacct WHERE acctuniqueid='maintenance-closed'
          AND acctstarttime='2026-01-01 11:00:00' AND acctstoptime='2026-01-01 11:01:00'
          AND acctinputoctets=7200 AND acctsessiontime=60") = 1 ]]
echo 'PASS: 24.0.3 maintenance, verified backup and restore, 9 to 26 migrations, schema parity, retained data and both accounting triggers.'
