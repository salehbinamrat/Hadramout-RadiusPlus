-- Preserve legacy records. No router, area or WAN can be inferred from a label.
ALTER TABLE `starlink_terminals`
  ADD COLUMN `routerId` VARCHAR(191) NULL,
  ADD COLUMN `areaId` VARCHAR(191) NULL,
  ADD COLUMN `wanPort` VARCHAR(80) NULL,
  ADD COLUMN `linkVersion` INTEGER NOT NULL DEFAULT 1,
  ADD UNIQUE INDEX `starlink_terminals_routerId_wanPort_key` (`routerId`, `wanPort`),
  ADD INDEX `starlink_terminals_areaId_idx` (`areaId`),
  ADD CONSTRAINT `starlink_terminals_routerId_fkey` FOREIGN KEY (`routerId`) REFERENCES `nas` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `starlink_terminals_areaId_fkey` FOREIGN KEY (`areaId`) REFERENCES `pppoe_areas` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE `starlink_readings` (
  `id` VARCHAR(191) NOT NULL,
  `terminalId` VARCHAR(191) NOT NULL,
  `bindingKey` CHAR(64) NOT NULL,
  `recordedBy` VARCHAR(191) NOT NULL,
  `checkedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `hardwareVersion` VARCHAR(191) NULL,
  `softwareVersion` VARCHAR(191) NULL,
  `disablementCode` VARCHAR(191) NULL,
  `activeAlerts` JSON NULL,
  `recoveredAlerts` JSON NULL,
  PRIMARY KEY (`id`),
  INDEX `starlink_readings_terminalId_bindingKey_checkedAt_idx` (`terminalId`, `bindingKey`, `checkedAt`),
  CONSTRAINT `starlink_readings_terminalId_fkey` FOREIGN KEY (`terminalId`) REFERENCES `starlink_terminals` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
