-- NULL preserves the current, central agentAccess policy. [] denies all.
ALTER TABLE `agents`
  ADD COLUMN `allowedProfileIds` TEXT NULL,
  ADD COLUMN `printContact` BOOLEAN NOT NULL DEFAULT false;
-- Count only unique, acknowledged print attempts after this migration.
ALTER TABLE `hotspot_vouchers`
  ADD COLUMN `agentPrintCount` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `agentPrintedAt` DATETIME(3) NULL;
