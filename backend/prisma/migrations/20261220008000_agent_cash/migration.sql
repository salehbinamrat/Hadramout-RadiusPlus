-- Manual sale is opt-in. Preserve the meaning of legacy SOLD rows.
ALTER TABLE `agents` ADD COLUMN `canSell` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `hotspot_vouchers`
  ADD COLUMN `soldAt` DATETIME(3) NULL,
  ADD INDEX `hotspot_vouchers_soldAt_routerId_idx` (`soldAt`, `routerId`);
