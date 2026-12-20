CREATE TABLE `antenna_nodes` (
  `id` VARCHAR(191) NOT NULL,
  `routerId` VARCHAR(191) NOT NULL,
  `areaId` VARCHAR(191) NOT NULL,
  `address` VARCHAR(15) NOT NULL,
  `fingerprint` VARCHAR(52) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `config` JSON NOT NULL,
  `vault` LONGTEXT NOT NULL,
  `identity` JSON NULL,
  `latest` JSON NULL,
  `counters` JSON NULL,
  `state` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  `mac` VARCHAR(17) NULL,
  `revision` INTEGER NOT NULL DEFAULT 1,
  `nextCheck` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `lease` VARCHAR(36) NULL,
  `leaseUntil` DATETIME(3) NULL,
  `request` VARCHAR(16) NULL,
  `requestedBy` VARCHAR(191) NULL,
  `fastUntil` DATETIME(3) NULL,
  `maintenanceFrom` DATETIME(3) NULL,
  `maintenanceTo` DATETIME(3) NULL,
  `lastSeen` DATETIME(3) NULL,
  `lastBackup` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `antenna_nodes_routerId_address_key` (`routerId`, `address`),
  UNIQUE INDEX `antenna_nodes_routerId_mac_key` (`routerId`, `mac`),
  UNIQUE INDEX `antenna_nodes_routerId_fingerprint_key` (`routerId`, `fingerprint`),
  INDEX `antenna_nodes_routerId_areaId_state_idx` (`routerId`, `areaId`, `state`),
  INDEX `antenna_nodes_nextCheck_leaseUntil_idx` (`nextCheck`, `leaseUntil`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `antenna_samples` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `nodeId` VARCHAR(191) NOT NULL,
  `at` DATETIME(3) NOT NULL,
  `metrics` JSON NOT NULL,
  CONSTRAINT `antenna_samples_nodeId_fkey` FOREIGN KEY (`nodeId`) REFERENCES `antenna_nodes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  UNIQUE INDEX `antenna_samples_nodeId_at_key` (`nodeId`, `at`),
  INDEX `antenna_samples_at_idx` (`at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `antenna_hours` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `nodeId` VARCHAR(191) NOT NULL,
  `at` DATETIME(3) NOT NULL,
  `summary` JSON NOT NULL,
  CONSTRAINT `antenna_hours_nodeId_fkey` FOREIGN KEY (`nodeId`) REFERENCES `antenna_nodes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  UNIQUE INDEX `antenna_hours_nodeId_at_key` (`nodeId`, `at`),
  INDEX `antenna_hours_at_idx` (`at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `antenna_events` (
  `id` VARCHAR(191) NOT NULL,
  `nodeId` VARCHAR(191) NOT NULL,
  `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `kind` VARCHAR(16) NOT NULL,
  `code` VARCHAR(48) NOT NULL,
  `activeKey` VARCHAR(191) NULL,
  UNIQUE INDEX `antenna_events_activeKey_key` (`activeKey`),
  `actor` VARCHAR(191) NULL,
  `assigned` VARCHAR(191) NULL,
  `ackBy` VARCHAR(191) NULL,
  `resolved` DATETIME(3) NULL,
  `context` JSON NULL,
  `notified` DATETIME(3) NULL,
  CONSTRAINT `antenna_events_nodeId_fkey` FOREIGN KEY (`nodeId`) REFERENCES `antenna_nodes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  INDEX `antenna_events_nodeId_kind_at_idx` (`nodeId`, `kind`, `at`),
  INDEX `antenna_events_kind_resolved_at_idx` (`kind`, `resolved`, `at`),
  INDEX `antenna_events_at_idx` (`at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `antenna_snapshots` (
  `id` VARCHAR(191) NOT NULL,
  `nodeId` VARCHAR(191) NOT NULL,
  `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `vault` LONGTEXT NOT NULL,
  `digest` VARCHAR(64) NOT NULL,
  `identity` JSON NOT NULL,
  `actor` VARCHAR(191) NOT NULL,
  CONSTRAINT `antenna_snapshots_nodeId_fkey` FOREIGN KEY (`nodeId`) REFERENCES `antenna_nodes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  INDEX `antenna_snapshots_nodeId_at_idx` (`nodeId`, `at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
