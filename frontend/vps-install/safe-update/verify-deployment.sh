#!/bin/bash
# Root-owned policy and hashes, application files checked as an unprivileged user.
verify_history() {
  local release=$1 mode=${2:-complete}
  mariadb --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot -BN "$DB" \
    -e "SELECT migration_name,checksum,IF(finished_at IS NULL,0,1),DATE_FORMAT(started_at,'%Y%m%d%H%i%s.%f') FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY started_at" |
    as_app node "$LIB/check-migration-history.mjs" "$mode" "$release" || return 1
  [ "$(mariadb --no-defaults --protocol=socket --socket=/run/mysqld/mysqld.sock -uroot -BN "$DB" \
    -e "SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME='hadramout_radacct_counters'")" = 1 ]
}
verify_identity() {
  as_app node -e '
    const fs=require("node:fs"),root=process.argv[1],expected=process.argv[2];
    if(fs.readFileSync(root+"/VERSION","utf8").trim()!==expected)process.exit(1);
    for(const dir of ["","backend/","frontend/","packages/shared-types/"])
      if(JSON.parse(fs.readFileSync(root+"/"+dir+"package.json","utf8")).version!==expected)process.exit(1);
  ' "$1" "$2"
}
