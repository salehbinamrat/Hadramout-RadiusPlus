-- A zero facility cannot be used for deferred purchases.
ALTER TABLE `agents`
  ADD COLUMN `creditLimit` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `creditUsed` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `commissionBps` INTEGER NULL,
  ADD COLUMN `parentShareBps` INTEGER NOT NULL DEFAULT 0;
