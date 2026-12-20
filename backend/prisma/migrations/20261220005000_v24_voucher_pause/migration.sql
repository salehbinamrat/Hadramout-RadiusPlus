-- AlterTable
ALTER TABLE `hotspot_vouchers` ADD COLUMN `disconnectState` VARCHAR(16) NULL,
    ADD COLUMN `pauseAttempt` VARCHAR(36) NULL,
    ADD COLUMN `pauseCheckId` INTEGER NULL,
    ADD COLUMN `pauseDeadline` DATETIME(3) NULL,
    ADD COLUMN `pauseFreeze` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `pauseLeaseUntil` DATETIME(3) NULL,
    ADD COLUMN `pauseRevision` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `pausedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `voucher_issue_batches` ADD COLUMN `lastPdfAt` DATETIME(3) NULL,
    ADD COLUMN `printCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `printDesignId` CHAR(64) NULL;

-- CreateTable
CREATE TABLE `voucher_print_designs` (
    `id` CHAR(64) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `visualConfig` JSON NOT NULL,
    `backgroundImage` LONGTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `hotspot_vouchers_pausedAt_idx` ON `hotspot_vouchers`(`pausedAt`);

