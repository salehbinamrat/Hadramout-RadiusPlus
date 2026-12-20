-- Legacy DEPOSIT_REQUEST rows stay in place for reconciliation.
CREATE TABLE IF NOT EXISTS `topup_requests` (
  `id` VARCHAR(191) NOT NULL,
  `pppoeUserId` VARCHAR(191) NULL,
  `pppoeUsername` VARCHAR(191) NOT NULL,
  `requestedBy` VARCHAR(191) NOT NULL,
  `amount` INTEGER NOT NULL,
  `paymentMethod` VARCHAR(191) NOT NULL,
  `note` TEXT NULL,
  `proofPath` VARCHAR(500) NULL,
  `status` ENUM('PENDING','SUCCESS','FAILED') NOT NULL DEFAULT 'PENDING',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `decidedAt` DATETIME(3) NULL,
  `decidedBy` VARCHAR(191) NULL,
  PRIMARY KEY (`id`),
  INDEX `topup_requests_pppoeUserId_idx` (`pppoeUserId`),
  INDEX `topup_requests_status_createdAt_idx` (`status`, `createdAt`),
  CONSTRAINT `topup_requests_pppoeUserId_fkey` FOREIGN KEY (`pppoeUserId`) REFERENCES `pppoe_users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
