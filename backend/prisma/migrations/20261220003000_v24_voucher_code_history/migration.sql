-- Keep a durable, case-insensitive reservation even when unused stock is deleted.
-- Only currently retained vouchers can be backfilled. No customer or login data is copied.
CREATE TABLE `voucher_code_history` (
  `digest` CHAR(64) NOT NULL,
  PRIMARY KEY (`digest`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `voucher_code_history` (`digest`)
SELECT DISTINCT SHA2(LOWER(TRIM(`code`)), 256) FROM `hotspot_vouchers`;
