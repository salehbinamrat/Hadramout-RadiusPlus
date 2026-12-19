-- Only verified samples advance this clock. The caller scopes by current NAS.
CREATE TABLE `session_observations` (
  `router_id` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(12) NOT NULL,
  `read_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`router_id`, `kind`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Never assign current prices or profiles to an unknown historical invoice.
ALTER TABLE `invoices`
  ADD COLUMN `issued_profile_id` VARCHAR(191) NULL,
  ADD COLUMN `issued_profile_name` VARCHAR(191) NULL,
  ADD COLUMN `issued_profile_price` INTEGER NULL,
  ADD INDEX `invoices_report_created_id_idx` (`createdAt`, `id`);

CREATE INDEX `pppoe_users_report_created_id_idx` ON `pppoe_users` (`createdAt`, `id`);
