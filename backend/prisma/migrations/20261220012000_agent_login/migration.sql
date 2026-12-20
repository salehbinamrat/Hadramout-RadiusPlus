-- Deliberately separate from agents so normal agent queries never return password hashes.
-- An account without a credential cannot log in. No shared or phone-derived password.
CREATE TABLE `agent_login_credentials` (
    `agentId` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(60) NOT NULL,
    `requireOtp` BOOLEAN NOT NULL DEFAULT true,
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`agentId`),
    CONSTRAINT `agent_login_credentials_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `agents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Retire all sessions issued under the previous sign-in policy.
UPDATE `agents` SET `sessionVersion` = `sessionVersion` + 1;
