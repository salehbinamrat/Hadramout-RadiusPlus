-- A zero facility cannot be used for deferred purchases.
ALTER TABLE `agents`
  ADD COLUMN `creditLimit` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `creditUsed` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `parentShareBps` INTEGER NOT NULL DEFAULT 0;
-- Preserve the amount and prices of every existing profile until explicitly repriced.
ALTER TABLE `hotspot_profiles` ADD COLUMN `commissionBps` INTEGER NULL;
