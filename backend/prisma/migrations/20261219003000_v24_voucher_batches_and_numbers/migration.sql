-- Additive migration. Pause voucher purchases/issuance during upgrade so
-- legacy writers cannot insert new numbers between seeding and cut-over.
CREATE TABLE `voucher_issue_batches` (
  `batch_code` VARCHAR(191) NOT NULL,
  `fingerprint` VARCHAR(64) NOT NULL,
  `profile_snapshot` TEXT NOT NULL,
  `total` INTEGER NOT NULL,
  `issued` INTEGER NOT NULL DEFAULT 0,
  `parts` JSON NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`batch_code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `voucher_order_days` (
  `day` CHAR(8) NOT NULL,
  `last_number` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Seed from the greatest *numeric* suffix, including cancelled/expired
-- orders, even when earlier numbers were removed or the sequence passed 9999.
INSERT INTO `voucher_order_days` (`day`, `last_number`)
SELECT SUBSTRING(`orderNumber`, 5, 8), MAX(CAST(SUBSTRING(`orderNumber`, 14) AS UNSIGNED))
FROM `voucher_orders`
WHERE `orderNumber` REGEXP '^EVC-[0-9]{8}-[0-9]{1,19}$'
GROUP BY SUBSTRING(`orderNumber`, 5, 8);
