-- Existing issuance receipts remain authoritative. Do not infer terms for old stock.
ALTER TABLE `agents`
  ADD COLUMN `accrualPoint` VARCHAR(16) NOT NULL DEFAULT 'ISSUE',
  ADD COLUMN `creditReserved` INT NOT NULL DEFAULT 0,
  ADD COLUMN `balanceReserved` INT NOT NULL DEFAULT 0;
ALTER TABLE `hotspot_vouchers`
  ADD COLUMN `settlementPoint` VARCHAR(16) NULL,
  ADD COLUMN `fundingSource` VARCHAR(12) NULL,
  ADD COLUMN `settledAt` DATETIME(3) NULL,
  ADD COLUMN `cancelledAt` DATETIME(3) NULL;
