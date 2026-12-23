-- No account name, credential or packet body in the operational timeline.
CREATE TABLE radius_attempts (
  id CHAR(32) NOT NULL PRIMARY KEY,
  router_id VARCHAR(191) NOT NULL,
  source_ip VARCHAR(45) NOT NULL,
  declared_ip VARCHAR(45),
  voucher_id VARCHAR(191),
  outcome VARCHAR(32) NOT NULL,
  elapsed_ms INT UNSIGNED,
  created_at DATETIME(3) NOT NULL,
  session_key VARCHAR(32),
  accounted_at DATETIME(3),
  stopped_at DATETIME(3),
  disconnect_ack BOOLEAN,
  INDEX radius_recent (router_id,created_at),
  INDEX radius_admission (voucher_id,created_at),
  INDEX radius_cleanup (created_at)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- An explicit secondary NAS grant never changes the owning router.
CREATE TABLE voucher_radius_grants (
  voucher_id VARCHAR(191) NOT NULL,
  owner_id VARCHAR(191) NOT NULL,
  router_id VARCHAR(191) NOT NULL,
  PRIMARY KEY (voucher_id,router_id),
  INDEX grant_router (router_id),
  CONSTRAINT `voucher_radius_grants_voucher_id_fkey` FOREIGN KEY (voucher_id) REFERENCES hotspot_vouchers(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `voucher_radius_grants_router_id_fkey` FOREIGN KEY (router_id) REFERENCES nas(id) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE INDEX radius_ip_alias ON nas(ipAddress);
CREATE INDEX radius_acct_recent ON radacct(nasipaddress,acctupdatetime);
