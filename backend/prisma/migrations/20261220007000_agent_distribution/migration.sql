-- Existing agents keep their assignment and have no additional issue cap.
ALTER TABLE `agents`
  ADD COLUMN `parentAgentId` VARCHAR(191) NULL,
  ADD COLUMN `canIssue` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `canPrint` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `dailyIssueLimit` INTEGER NULL,
  ADD COLUMN `monthlyIssueLimit` INTEGER NULL,
  ADD INDEX `agents_parentAgentId_idx` (`parentAgentId`),
  ADD CONSTRAINT `agents_parentAgentId_fkey` FOREIGN KEY (`parentAgentId`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX `activity_logs_userId_action_createdAt_idx` ON `activity_logs`(`userId`, `action`, `createdAt`);
