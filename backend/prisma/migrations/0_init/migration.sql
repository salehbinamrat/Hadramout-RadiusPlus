-- CreateTable
CREATE TABLE `agent_sales` (
    `id` VARCHAR(191) NOT NULL,
    `agentId` VARCHAR(191) NOT NULL,
    `voucherCode` VARCHAR(191) NOT NULL,
    `profileName` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `paymentStatus` VARCHAR(191) NOT NULL DEFAULT 'UNPAID',
    `paymentDate` DATETIME(3) NULL,
    `paymentMethod` VARCHAR(191) NULL,
    `paymentNote` TEXT NULL,
    `paidAmount` INTEGER NOT NULL DEFAULT 0,

    INDEX `agent_sales_agentId_idx`(`agentId`),
    INDEX `agent_sales_createdAt_idx`(`createdAt`),
    INDEX `agent_sales_paymentStatus_idx`(`paymentStatus`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `agent_deposits` (
    `id` VARCHAR(191) NOT NULL,
    `agentId` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `paymentGateway` VARCHAR(191) NULL,
    `paymentToken` VARCHAR(191) NULL,
    `paymentUrl` TEXT NULL,
    `transactionId` VARCHAR(191) NULL,
    `targetBankName` VARCHAR(191) NULL,
    `targetBankAccountNumber` VARCHAR(191) NULL,
    `targetBankAccountName` VARCHAR(191) NULL,
    `senderAccountName` VARCHAR(191) NULL,
    `senderAccountNumber` VARCHAR(191) NULL,
    `receiptImage` TEXT NULL,
    `note` TEXT NULL,
    `paidAt` DATETIME(3) NULL,
    `expiredAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `agent_deposits_paymentToken_key`(`paymentToken`),
    INDEX `agent_deposits_agentId_idx`(`agentId`),
    INDEX `agent_deposits_status_idx`(`status`),
    INDEX `agent_deposits_paymentToken_idx`(`paymentToken`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `agents` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NULL,
    `address` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `balance` INTEGER NOT NULL DEFAULT 0,
    `minBalance` INTEGER NOT NULL DEFAULT 0,
    `routerId` VARCHAR(191) NULL,
    `lastLogin` DATETIME(3) NULL,
    `sessionVersion` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `agents_phone_key`(`phone`),
    INDEX `agents_phone_idx`(`phone`),
    INDEX `agents_routerId_idx`(`routerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `companies` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `address` VARCHAR(191) NULL,
    `phone` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `logo` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `adminPhone` VARCHAR(191) NULL,
    `baseUrl` VARCHAR(191) NULL DEFAULT 'http://localhost:3000',
    `timezone` VARCHAR(191) NULL DEFAULT 'Asia/Jakarta',
    `bankAccounts` JSON NULL,
    `poweredBy` VARCHAR(191) NULL DEFAULT 'SALFANET RADIUS',
    `customerIdPrefix` VARCHAR(10) NULL,
    `speedtestUrl` VARCHAR(255) NULL,
    `footerAdmin` TEXT NULL,
    `footerCustomer` TEXT NULL,
    `footerTechnician` TEXT NULL,
    `footerAgent` TEXT NULL,
    `footerCollector` TEXT NULL,
    `invoiceGenerateDays` INTEGER NULL DEFAULT 7,
    `gracePeriodDays` INTEGER NULL DEFAULT 0,
    `postpaidIsolirMode` ENUM('DUE_DATE', 'PAYMENT_DATE') NOT NULL DEFAULT 'DUE_DATE',
    `isolationEnabled` BOOLEAN NULL DEFAULT true,
    `isolationIpPool` VARCHAR(100) NULL DEFAULT '192.168.200.0/24',
    `isolationServerIp` VARCHAR(100) NULL,
    `isolationRateLimit` VARCHAR(50) NULL DEFAULT '64k/64k',
    `isolationRedirectUrl` TEXT NULL,
    `isolationMessage` TEXT NULL,
    `isolationAllowDns` BOOLEAN NULL DEFAULT true,
    `isolationAllowPayment` BOOLEAN NULL DEFAULT true,
    `isolationNotifyWhatsapp` BOOLEAN NULL DEFAULT true,
    `isolationNotifyEmail` BOOLEAN NULL DEFAULT false,
    `isolationWhatsappTemplateId` VARCHAR(191) NULL,
    `isolationEmailTemplateId` VARCHAR(191) NULL,
    `isolationHtmlTemplateId` VARCHAR(191) NULL,
    `pppoeRenewalAnytime` BOOLEAN NULL DEFAULT false,
    `pppoeRenewalDaysBefore` INTEGER NULL DEFAULT 7,
    `referralEnabled` BOOLEAN NULL DEFAULT false,
    `referralRewardAmount` INTEGER NULL DEFAULT 10000,
    `referralRewardType` VARCHAR(191) NULL DEFAULT 'FIRST_PAYMENT',
    `referralRewardBoth` BOOLEAN NULL DEFAULT false,
    `referralReferredAmount` INTEGER NULL DEFAULT 0,
    `qrisStaticCode` TEXT NULL,
    `qrisMerchantName` VARCHAR(191) NULL,
    `qrisEnabled` BOOLEAN NULL DEFAULT false,
    `qrisDeviceKey` VARCHAR(100) NULL,
    `qrisDeviceSecret` VARCHAR(100) NULL,
    `qrisUniqueMin` INTEGER NULL DEFAULT 1,
    `qrisUniqueMax` INTEGER NULL DEFAULT 999,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `qris_pending` (
    `id` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(191) NULL,
    `userId` VARCHAR(191) NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `baseAmount` INTEGER NOT NULL,
    `uniqueAmount` INTEGER NOT NULL,
    `qrString` TEXT NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `sourceApp` VARCHAR(191) NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `paidAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `qris_pending_orderId_key`(`orderId`),
    INDEX `qris_pending_uniqueAmount_idx`(`uniqueAmount`),
    INDEX `qris_pending_status_idx`(`status`),
    INDEX `qris_pending_invoiceId_idx`(`invoiceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `isolation_templates` (
    `id` VARCHAR(191) NOT NULL,
    `type` ENUM('whatsapp', 'email', 'html_page') NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `subject` VARCHAR(500) NULL,
    `message` TEXT NOT NULL,
    `variables` JSON NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `isolation_templates_type_idx`(`type`),
    INDEX `isolation_templates_isActive_idx`(`isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hotspot_profiles` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `sharedUsers` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `agentAccess` BOOLEAN NOT NULL DEFAULT true,
    `costPrice` INTEGER NOT NULL,
    `eVoucherAccess` BOOLEAN NOT NULL DEFAULT true,
    `groupProfile` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `resellerFee` INTEGER NOT NULL DEFAULT 0,
    `sellingPrice` INTEGER NOT NULL,
    `speed` VARCHAR(191) NOT NULL,
    `validityUnit` ENUM('MINUTES', 'HOURS', 'DAYS', 'MONTHS') NOT NULL,
    `validityValue` INTEGER NOT NULL,
    `usageQuota` BIGINT NULL,
    `usageDuration` INTEGER NULL,
    `usageDurationUnit` ENUM('MINUTES', 'HOURS', 'DAYS', 'MONTHS') NOT NULL DEFAULT 'HOURS',
    `voucherTemplateId` VARCHAR(191) NULL,

    UNIQUE INDEX `hotspot_profiles_name_key`(`name`),
    INDEX `hotspot_profiles_voucherTemplateId_idx`(`voucherTemplateId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hotspot_vouchers` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NULL,
    `profileId` VARCHAR(191) NOT NULL,
    `routerId` VARCHAR(191) NULL,
    `agentId` VARCHAR(191) NULL,
    `voucherType` VARCHAR(191) NOT NULL DEFAULT 'same',
    `codeType` VARCHAR(191) NOT NULL DEFAULT 'alphanumeric',
    `status` ENUM('WAITING', 'ACTIVE', 'EXPIRED', 'SOLD') NOT NULL DEFAULT 'WAITING',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `batchCode` VARCHAR(191) NULL,
    `expiresAt` DATETIME(3) NULL,
    `firstLoginAt` DATETIME(3) NULL,
    `lastUsedBy` VARCHAR(191) NULL,
    `orderId` VARCHAR(191) NULL,

    UNIQUE INDEX `hotspot_vouchers_code_key`(`code`),
    INDEX `hotspot_vouchers_batchCode_idx`(`batchCode`),
    INDEX `hotspot_vouchers_orderId_idx`(`orderId`),
    INDEX `hotspot_vouchers_profileId_fkey`(`profileId`),
    INDEX `hotspot_vouchers_routerId_idx`(`routerId`),
    INDEX `hotspot_vouchers_agentId_idx`(`agentId`),
    INDEX `hotspot_vouchers_status_idx`(`status`),
    INDEX `hotspot_vouchers_status_expiresAt_idx`(`status`, `expiresAt`),
    INDEX `hotspot_vouchers_code_status_idx`(`code`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `invoices` (
    `id` VARCHAR(191) NOT NULL,
    `invoiceNumber` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `amount` INTEGER NOT NULL,
    `status` ENUM('PENDING', 'PAID', 'OVERDUE', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `dueDate` DATETIME(3) NOT NULL,
    `paidAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `paymentLink` VARCHAR(191) NULL,
    `paymentToken` VARCHAR(191) NULL,
    `customerName` VARCHAR(191) NULL,
    `customerPhone` VARCHAR(191) NULL,
    `customerEmail` VARCHAR(191) NULL,
    `customerUsername` VARCHAR(191) NULL,
    `sentReminders` TEXT NULL,
    `notes` TEXT NULL,
    `paid_by_id` VARCHAR(191) NULL,
    `paymentMethod` VARCHAR(20) NULL,
    `collectorProof` MEDIUMTEXT NULL,
    `discountReason` VARCHAR(255) NULL,
    `discount_by_id` VARCHAR(191) NULL,
    `settlement_confirmed_by` VARCHAR(191) NULL,
    `settlement_confirmed_at` DATETIME(3) NULL,
    `invoiceType` ENUM('MONTHLY', 'INSTALLATION', 'ADDON', 'TOPUP', 'RENEWAL') NOT NULL DEFAULT 'MONTHLY',
    `baseAmount` INTEGER NULL,
    `taxRate` DECIMAL(5, 2) NULL,
    `additionalFees` JSON NULL,
    `addonAmount` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `invoices_invoiceNumber_key`(`invoiceNumber`),
    UNIQUE INDEX `invoices_paymentToken_key`(`paymentToken`),
    INDEX `invoices_userId_fkey`(`userId`),
    INDEX `invoices_status_idx`(`status`),
    INDEX `invoices_dueDate_idx`(`dueDate`),
    INDEX `invoices_invoiceType_idx`(`invoiceType`),
    INDEX `invoices_userId_status_idx`(`userId`, `status`),
    INDEX `invoices_status_dueDate_idx`(`status`, `dueDate`),
    INDEX `invoices_paidAt_idx`(`paidAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `vpn_servers` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `host` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NOT NULL,
    `apiPort` INTEGER NOT NULL DEFAULT 8728,
    `subnet` VARCHAR(191) NOT NULL,
    `poolStart` INTEGER NOT NULL DEFAULT 10,
    `poolEnd` INTEGER NOT NULL DEFAULT 254,
    `gateway` VARCHAR(191) NULL,
    `l2tpEnabled` BOOLEAN NOT NULL DEFAULT false,
    `sstpEnabled` BOOLEAN NOT NULL DEFAULT false,
    `pptpEnabled` BOOLEAN NOT NULL DEFAULT false,
    `wgEnabled` BOOLEAN NOT NULL DEFAULT false,
    `wgPublicKey` TEXT NULL,
    `wgPort` INTEGER NULL DEFAULT 51820,
    `openVpnEnabled` BOOLEAN NOT NULL DEFAULT false,
    `openVpnPort` INTEGER NULL DEFAULT 1194,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `vpn_clients` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `vpnServerId` VARCHAR(191) NOT NULL,
    `vpnIp` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NOT NULL,
    `vpnType` VARCHAR(191) NOT NULL DEFAULT 'L2TP',
    `description` TEXT NULL,
    `winboxPort` INTEGER NULL,
    `apiUsername` VARCHAR(191) NULL,
    `apiPassword` VARCHAR(191) NULL,
    `clientPublicKey` TEXT NULL,
    `clientPrivateKey` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `isRadiusServer` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `vpn_clients_username_key`(`username`),
    UNIQUE INDEX `vpn_clients_vpnServerId_vpnIp_key`(`vpnServerId`, `vpnIp`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `nas` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nasname` VARCHAR(191) NOT NULL,
    `shortname` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL DEFAULT 'mikrotik',
    `authMode` VARCHAR(191) NOT NULL DEFAULT 'radius',
    `ipAddress` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NULL,
    `password` VARCHAR(191) NULL,
    `port` INTEGER NOT NULL DEFAULT 8728,
    `secret` VARCHAR(191) NOT NULL DEFAULT 'secret123',
    `ports` INTEGER NOT NULL DEFAULT 1812,
    `server` VARCHAR(191) NULL,
    `community` VARCHAR(191) NULL,
    `description` VARCHAR(191) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `vpnClientId` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `nas_nasname_idx`(`nasname`),
    INDEX `nas_shortname_idx`(`shortname`),
    INDEX `nas_vpnClientId_idx`(`vpnClientId`),
    UNIQUE INDEX `nas_nasname_ports_secret_key`(`nasname`, `ports`, `secret`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_gateways` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `midtransClientKey` VARCHAR(191) NULL,
    `midtransEnvironment` VARCHAR(191) NOT NULL DEFAULT 'sandbox',
    `midtransServerKey` VARCHAR(191) NULL,
    `provider` VARCHAR(191) NOT NULL,
    `xenditApiKey` VARCHAR(191) NULL,
    `xenditEnvironment` VARCHAR(191) NOT NULL DEFAULT 'sandbox',
    `xenditWebhookToken` VARCHAR(191) NULL,
    `duitkuMerchantCode` VARCHAR(191) NULL,
    `duitkuApiKey` VARCHAR(191) NULL,
    `duitkuEnvironment` VARCHAR(191) NOT NULL DEFAULT 'sandbox',
    `tripayMerchantCode` VARCHAR(191) NULL,
    `tripayApiKey` VARCHAR(191) NULL,
    `tripayPrivateKey` VARCHAR(191) NULL,
    `tripayEnvironment` VARCHAR(191) NOT NULL DEFAULT 'sandbox',

    UNIQUE INDEX `payment_gateways_provider_key`(`provider`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payments` (
    `id` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `method` VARCHAR(191) NOT NULL,
    `gatewayId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL,
    `notes` TEXT NULL,
    `paidAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `payments_invoiceId_key`(`invoiceId`),
    INDEX `payments_gatewayId_fkey`(`gatewayId`),
    INDEX `payments_invoiceId_fkey`(`invoiceId`),
    INDEX `payments_status_idx`(`status`),
    INDEX `payments_paidAt_idx`(`paidAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `registration_requests` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `address` VARCHAR(191) NOT NULL,
    `profileId` VARCHAR(191) NOT NULL,
    `installationFee` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    `notes` TEXT NULL,
    `referralCode` VARCHAR(10) NULL,
    `idCardNumber` VARCHAR(20) NULL,
    `idCardPhoto` TEXT NULL,
    `areaId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `rejectionReason` TEXT NULL,
    `invoiceId` VARCHAR(191) NULL,
    `pppoeUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `registration_requests_phone_key`(`phone`),
    UNIQUE INDEX `registration_requests_invoiceId_key`(`invoiceId`),
    UNIQUE INDEX `registration_requests_pppoeUserId_key`(`pppoeUserId`),
    INDEX `registration_requests_profileId_idx`(`profileId`),
    INDEX `registration_requests_status_idx`(`status`),
    INDEX `registration_requests_phone_idx`(`phone`),
    INDEX `registration_requests_areaId_idx`(`areaId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `pppoe_customers` (
    `id` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(10) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NULL,
    `address` TEXT NULL,
    `idCardNumber` VARCHAR(50) NULL,
    `idCardPhoto` VARCHAR(500) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `areaId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `pppoe_customers_customerId_key`(`customerId`),
    INDEX `pppoe_customers_phone_idx`(`phone`),
    INDEX `pppoe_customers_customerId_idx`(`customerId`),
    INDEX `pppoe_customers_isActive_idx`(`isActive`),
    INDEX `pppoe_customers_areaId_idx`(`areaId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `pppoe_profiles` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `price` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `description` VARCHAR(191) NULL,
    `downloadSpeed` INTEGER NOT NULL,
    `uploadSpeed` INTEGER NOT NULL,
    `rateLimit` VARCHAR(191) NULL,
    `groupName` VARCHAR(191) NOT NULL,
    `mikrotikProfileName` VARCHAR(191) NULL,
    `ipPoolName` VARCHAR(191) NULL,
    `ipPoolRange` VARCHAR(191) NULL,
    `localAddress` VARCHAR(191) NULL,
    `radiusPoolName` VARCHAR(191) NULL,
    `lastRouterId` VARCHAR(191) NULL,
    `hpp` INTEGER NULL,
    `ppnActive` BOOLEAN NOT NULL DEFAULT false,
    `ppnRate` INTEGER NOT NULL DEFAULT 11,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `hiddenFromPublic` BOOLEAN NOT NULL DEFAULT false,
    `lastSyncAt` DATETIME(3) NULL,
    `syncedToRadius` BOOLEAN NOT NULL DEFAULT false,
    `validityUnit` ENUM('MINUTES', 'HOURS', 'DAYS', 'MONTHS') NOT NULL DEFAULT 'MONTHS',
    `validityValue` INTEGER NOT NULL DEFAULT 1,
    `sharedUser` BOOLEAN NOT NULL DEFAULT true,

    UNIQUE INDEX `pppoe_profiles_name_key`(`name`),
    INDEX `pppoe_profiles_groupName_idx`(`groupName`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `pppoe_areas` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `pppoe_areas_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `pppoe_users` (
    `id` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `customer_id` VARCHAR(20) NULL,
    `pppoe_customer_id` VARCHAR(191) NULL,
    `password` VARCHAR(191) NOT NULL,
    `profileId` VARCHAR(191) NULL,
    `areaId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `ipAddress` VARCHAR(191) NULL,
    `macAddress` VARCHAR(191) NULL,
    `comment` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `expiredAt` DATETIME(3) NULL,
    `address` VARCHAR(191) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `email` VARCHAR(191) NULL,
    `lastSyncAt` DATETIME(3) NULL,
    `name` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(191) NOT NULL,
    `syncedToRadius` BOOLEAN NOT NULL DEFAULT false,
    `routerId` VARCHAR(191) NULL,
    `subscriptionType` ENUM('POSTPAID', 'PREPAID') NOT NULL DEFAULT 'POSTPAID',
    `lastPaymentDate` DATETIME(3) NULL,
    `billingDay` INTEGER NULL DEFAULT 1,
    `autoIsolationEnabled` BOOLEAN NOT NULL DEFAULT true,
    `postpaidIsolirMode` ENUM('DUE_DATE', 'PAYMENT_DATE') NOT NULL DEFAULT 'DUE_DATE',
    `balance` INTEGER NOT NULL DEFAULT 0,
    `autoRenewal` BOOLEAN NOT NULL DEFAULT false,
    `connectionType` ENUM('PPPOE', 'HOTSPOT', 'STATIC_IP') NOT NULL DEFAULT 'PPPOE',
    `fcmTokens` TEXT NULL,
    `idCardNumber` VARCHAR(50) NULL,
    `idCardPhoto` VARCHAR(500) NULL,
    `installationPhotos` JSON NULL,
    `followRoad` BOOLEAN NOT NULL DEFAULT false,
    `odp` VARCHAR(100) NULL,
    `discount` INTEGER NULL DEFAULT 0,
    `discountNote` VARCHAR(255) NULL,
    `installDate` DATETIME(3) NULL,
    `referralCode` VARCHAR(10) NULL,
    `referred_by_id` VARCHAR(191) NULL,
    `registered_by_technician_id` VARCHAR(191) NULL,
    `installer_id` VARCHAR(191) NULL,
    `approvalStatus` VARCHAR(20) NULL,
    `approved_by` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,

    UNIQUE INDEX `pppoe_users_username_key`(`username`),
    UNIQUE INDEX `pppoe_users_customer_id_key`(`customer_id`),
    UNIQUE INDEX `pppoe_users_referralCode_key`(`referralCode`),
    INDEX `pppoe_users_profileId_fkey`(`profileId`),
    INDEX `pppoe_users_routerId_fkey`(`routerId`),
    INDEX `pppoe_users_areaId_idx`(`areaId`),
    INDEX `pppoe_users_status_idx`(`status`),
    INDEX `pppoe_users_username_idx`(`username`),
    INDEX `pppoe_users_subscriptionType_idx`(`subscriptionType`),
    INDEX `pppoe_users_billingDay_idx`(`billingDay`),
    INDEX `pppoe_users_autoRenewal_idx`(`autoRenewal`),
    INDEX `pppoe_users_referralCode_idx`(`referralCode`),
    INDEX `pppoe_users_referred_by_id_idx`(`referred_by_id`),
    INDEX `pppoe_users_pppoe_customer_id_idx`(`pppoe_customer_id`),
    INDEX `pppoe_users_registered_by_technician_id_idx`(`registered_by_technician_id`),
    INDEX `pppoe_users_installer_id_idx`(`installer_id`),
    INDEX `pppoe_users_approvalStatus_idx`(`approvalStatus`),
    INDEX `pppoe_users_phone_idx`(`phone`),
    INDEX `pppoe_users_expiredAt_idx`(`expiredAt`),
    INDEX `pppoe_users_status_expiredAt_idx`(`status`, `expiredAt`),
    INDEX `pppoe_users_subscriptionType_status_idx`(`subscriptionType`, `status`),
    INDEX `pppoe_users_lastPaymentDate_idx`(`lastPaymentDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radacct` (
    `radacctid` BIGINT NOT NULL AUTO_INCREMENT,
    `acctsessionid` VARCHAR(64) NOT NULL,
    `acctuniqueid` VARCHAR(32) NOT NULL,
    `username` VARCHAR(64) NOT NULL,
    `groupname` VARCHAR(64) NOT NULL DEFAULT '',
    `realm` VARCHAR(64) NULL,
    `nasipaddress` VARCHAR(15) NOT NULL,
    `nasportid` VARCHAR(32) NULL,
    `nasporttype` VARCHAR(32) NULL,
    `acctstarttime` DATETIME(3) NULL,
    `acctupdatetime` DATETIME(3) NULL,
    `acctstoptime` DATETIME(3) NULL,
    `acctinterval` INTEGER NULL,
    `acctsessiontime` INTEGER UNSIGNED NULL,
    `acctauthentic` VARCHAR(32) NULL,
    `connectinfo_start` VARCHAR(50) NULL,
    `connectinfo_stop` VARCHAR(50) NULL,
    `acctinputoctets` BIGINT NULL,
    `acctoutputoctets` BIGINT NULL,
    `calledstationid` VARCHAR(50) NOT NULL,
    `callingstationid` VARCHAR(50) NOT NULL,
    `acctterminatecause` VARCHAR(32) NOT NULL,
    `servicetype` VARCHAR(32) NULL,
    `framedprotocol` VARCHAR(32) NULL,
    `framedipaddress` VARCHAR(15) NOT NULL,
    `framedipv6address` VARCHAR(45) NOT NULL DEFAULT '',
    `framedipv6prefix` VARCHAR(45) NOT NULL DEFAULT '',
    `framedinterfaceid` VARCHAR(44) NOT NULL DEFAULT '',
    `delegatedipv6prefix` VARCHAR(45) NOT NULL DEFAULT '',

    UNIQUE INDEX `radacct_acctuniqueid_key`(`acctuniqueid`),
    INDEX `radacct_acctinterval_idx`(`acctinterval`),
    INDEX `radacct_acctsessionid_idx`(`acctsessionid`),
    INDEX `radacct_acctsessiontime_idx`(`acctsessiontime`),
    INDEX `radacct_acctstarttime_idx`(`acctstarttime`),
    INDEX `radacct_acctstoptime_idx`(`acctstoptime`),
    INDEX `radacct_framedipaddress_idx`(`framedipaddress`),
    INDEX `radacct_nasipaddress_idx`(`nasipaddress`),
    INDEX `radacct_username_idx`(`username`),
    INDEX `radacct_username_acctstoptime_idx`(`username`, `acctstoptime`),
    INDEX `radacct_acctstoptime_acctupdatetime_idx`(`acctstoptime`, `acctupdatetime`),
    PRIMARY KEY (`radacctid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radacct_usage_archive` (
    `username` VARCHAR(64) NOT NULL,
    `archived_input_bytes` BIGINT NOT NULL DEFAULT 0,
    `archived_output_bytes` BIGINT NOT NULL DEFAULT 0,
    `archived_total_bytes` BIGINT NOT NULL DEFAULT 0,
    `archived_session_time` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `archived_sessions_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `last_archived_radacct_id` BIGINT NOT NULL DEFAULT 0,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`username`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radcheck` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(64) NOT NULL,
    `attribute` VARCHAR(64) NOT NULL,
    `op` CHAR(2) NOT NULL DEFAULT ':=',
    `value` VARCHAR(253) NOT NULL,
    `nas_identifier` VARCHAR(128) NULL,

    INDEX `radcheck_username_idx`(`username`),
    INDEX `radcheck_nas_identifier_idx`(`nas_identifier`),
    UNIQUE INDEX `radcheck_username_attribute_nas_identifier_key`(`username`, `attribute`, `nas_identifier`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radgroupcheck` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `groupname` VARCHAR(64) NOT NULL,
    `attribute` VARCHAR(64) NOT NULL,
    `op` CHAR(2) NOT NULL DEFAULT '==',
    `value` VARCHAR(253) NOT NULL,

    INDEX `radgroupcheck_groupname_idx`(`groupname`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radgroupreply` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `groupname` VARCHAR(64) NOT NULL,
    `attribute` VARCHAR(64) NOT NULL,
    `op` CHAR(2) NOT NULL DEFAULT ':=',
    `value` VARCHAR(253) NOT NULL,

    INDEX `radgroupreply_groupname_idx`(`groupname`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radpostauth` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(64) NOT NULL,
    `pass` VARCHAR(64) NOT NULL,
    `reply` VARCHAR(32) NOT NULL,
    `authdate` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `radpostauth_authdate_idx`(`authdate`),
    INDEX `radpostauth_username_idx`(`username`),
    INDEX `radpostauth_username_authdate_idx`(`username`, `authdate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radreply` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(64) NOT NULL,
    `attribute` VARCHAR(64) NOT NULL,
    `op` CHAR(2) NOT NULL DEFAULT '=',
    `value` VARCHAR(253) NOT NULL,
    `nas_identifier` VARCHAR(128) NULL,

    INDEX `radreply_username_idx`(`username`),
    INDEX `radreply_nas_identifier_idx`(`nas_identifier`),
    UNIQUE INDEX `radreply_username_attribute_nas_identifier_key`(`username`, `attribute`, `nas_identifier`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radusergroup` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(64) NOT NULL,
    `groupname` VARCHAR(64) NOT NULL,
    `priority` INTEGER NOT NULL DEFAULT 1,
    `nas_identifier` VARCHAR(128) NULL,

    INDEX `radusergroup_groupname_idx`(`groupname`),
    INDEX `radusergroup_username_idx`(`username`),
    INDEX `radusergroup_nas_identifier_idx`(`nas_identifier`),
    UNIQUE INDEX `radusergroup_username_groupname_nas_identifier_key`(`username`, `groupname`, `nas_identifier`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sessions` (
    `id` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `nasIpAddress` VARCHAR(191) NOT NULL,
    `sessionId` VARCHAR(191) NOT NULL,
    `startTime` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `stopTime` DATETIME(3) NULL,
    `uploadBytes` BIGINT NOT NULL DEFAULT 0,
    `downloadBytes` BIGINT NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `sessions_sessionId_key`(`sessionId`),
    INDEX `sessions_userId_fkey`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `users` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `role` ENUM('ADMIN', 'AGENT', 'USER') NOT NULL DEFAULT 'ADMIN',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `users_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `voucher_orders` (
    `id` VARCHAR(191) NOT NULL,
    `orderNumber` VARCHAR(191) NOT NULL,
    `profileId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL DEFAULT 1,
    `customerName` VARCHAR(191) NOT NULL,
    `customerPhone` VARCHAR(191) NOT NULL,
    `customerEmail` VARCHAR(191) NULL,
    `totalAmount` INTEGER NOT NULL,
    `status` ENUM('PENDING', 'PAID', 'CANCELLED', 'EXPIRED') NOT NULL DEFAULT 'PENDING',
    `paymentToken` VARCHAR(191) NULL,
    `paymentLink` VARCHAR(191) NULL,
    `paidAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `voucher_orders_orderNumber_key`(`orderNumber`),
    UNIQUE INDEX `voucher_orders_paymentToken_key`(`paymentToken`),
    INDEX `voucher_orders_orderNumber_idx`(`orderNumber`),
    INDEX `voucher_orders_profileId_fkey`(`profileId`),
    INDEX `voucher_orders_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `voucher_templates` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `htmlTemplate` TEXT NOT NULL,
    `visualConfig` JSON NULL,
    `backgroundImage` LONGTEXT NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `webhook_logs` (
    `id` VARCHAR(191) NOT NULL,
    `gateway` VARCHAR(191) NOT NULL,
    `gatewayId` VARCHAR(191) NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL,
    `transactionId` VARCHAR(191) NULL,
    `amount` INTEGER NULL,
    `payload` TEXT NULL,
    `response` TEXT NULL,
    `success` BOOLEAN NOT NULL DEFAULT true,
    `errorMessage` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `webhook_logs_createdAt_idx`(`createdAt`),
    INDEX `webhook_logs_gatewayId_fkey`(`gatewayId`),
    INDEX `webhook_logs_gateway_idx`(`gateway`),
    INDEX `webhook_logs_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_history` (
    `id` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(191) NOT NULL,
    `message` TEXT NOT NULL,
    `status` VARCHAR(191) NOT NULL,
    `response` TEXT NULL,
    `providerName` VARCHAR(191) NULL,
    `providerType` VARCHAR(191) NULL,
    `sentAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_providers` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `apiKey` VARCHAR(191) NOT NULL,
    `apiUrl` VARCHAR(191) NOT NULL,
    `senderNumber` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `priority` INTEGER NOT NULL DEFAULT 0,
    `description` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_templates` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `message` TEXT NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `whatsapp_templates_type_key`(`type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `whatsapp_reminder_settings` (
    `id` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `reminderDays` TEXT NOT NULL,
    `reminderTime` VARCHAR(191) NOT NULL DEFAULT '09:00',
    `otpEnabled` BOOLEAN NOT NULL DEFAULT true,
    `otpExpiry` INTEGER NOT NULL DEFAULT 5,
    `batchSize` INTEGER NOT NULL DEFAULT 10,
    `batchDelay` INTEGER NOT NULL DEFAULT 60,
    `randomize` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_sessions` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(191) NOT NULL,
    `otpCode` VARCHAR(191) NULL,
    `otpExpiry` DATETIME(3) NULL,
    `token` VARCHAR(191) NULL,
    `expiresAt` DATETIME(3) NULL,
    `verified` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `customer_sessions_token_key`(`token`),
    INDEX `customer_sessions_phone_idx`(`phone`),
    INDEX `customer_sessions_token_idx`(`token`),
    INDEX `customer_sessions_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `push_subscriptions` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `endpoint` VARCHAR(500) NOT NULL,
    `p256dh` TEXT NOT NULL,
    `auth` TEXT NOT NULL,
    `expirationTime` DATETIME(3) NULL,
    `userAgent` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `lastUsedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `push_subscriptions_endpoint_key`(`endpoint`),
    INDEX `push_subscriptions_userId_isActive_idx`(`userId`, `isActive`),
    INDEX `push_subscriptions_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_push_tokens` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `token` VARCHAR(500) NOT NULL,
    `platform` VARCHAR(191) NOT NULL DEFAULT 'android',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `customer_push_tokens_token_key`(`token`),
    INDEX `customer_push_tokens_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `app_flags` (
    `key` VARCHAR(100) NOT NULL,
    `value` VARCHAR(255) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_app_notices` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `body` TEXT NOT NULL,
    `url` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_app_notices_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `agent_push_subscriptions` (
    `id` VARCHAR(191) NOT NULL,
    `agentId` VARCHAR(191) NOT NULL,
    `endpoint` VARCHAR(500) NOT NULL,
    `p256dh` TEXT NOT NULL,
    `auth` TEXT NOT NULL,
    `expirationTime` DATETIME(3) NULL,
    `userAgent` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `lastUsedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `agent_push_subscriptions_endpoint_key`(`endpoint`),
    INDEX `agent_push_subscriptions_agentId_isActive_idx`(`agentId`, `isActive`),
    INDEX `agent_push_subscriptions_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `technician_push_subscriptions` (
    `id` VARCHAR(191) NOT NULL,
    `technicianId` VARCHAR(191) NOT NULL,
    `endpoint` VARCHAR(500) NOT NULL,
    `p256dh` TEXT NOT NULL,
    `auth` TEXT NOT NULL,
    `expirationTime` DATETIME(3) NULL,
    `userAgent` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `lastUsedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `technician_push_subscriptions_endpoint_key`(`endpoint`),
    INDEX `technician_push_subscriptions_technicianId_isActive_idx`(`technicianId`, `isActive`),
    INDEX `technician_push_subscriptions_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `transaction_categories` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `type` ENUM('INCOME', 'EXPENSE') NOT NULL,
    `description` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `transaction_categories_name_key`(`name`),
    INDEX `transaction_categories_type_idx`(`type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `transactions` (
    `id` VARCHAR(191) NOT NULL,
    `categoryId` VARCHAR(191) NOT NULL,
    `type` ENUM('INCOME', 'EXPENSE') NOT NULL,
    `amount` INTEGER NOT NULL,
    `description` TEXT NOT NULL,
    `date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `reference` VARCHAR(191) NULL,
    `notes` TEXT NULL,
    `createdBy` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `pppoe_user_id` VARCHAR(191) NULL,
    `customer_linked_at` DATETIME(3) NULL,

    INDEX `transactions_categoryId_idx`(`categoryId`),
    INDEX `transactions_type_idx`(`type`),
    INDEX `transactions_date_idx`(`date`),
    INDEX `transactions_reference_idx`(`reference`),
    INDEX `transactions_pppoe_user_id_idx`(`pppoe_user_id`),
    INDEX `transactions_customer_linked_at_idx`(`customer_linked_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `regulatory_settings` (
    `id` VARCHAR(191) NOT NULL DEFAULT 'default',
    `bhpRate` DECIMAL(5, 2) NOT NULL DEFAULT 0.50,
    `usoRate` DECIMAL(5, 2) NOT NULL DEFAULT 1.25,
    `pphFinalRate` DECIMAL(5, 2) NOT NULL DEFAULT 0,
    `revenueBasis` VARCHAR(20) NOT NULL DEFAULT 'ISSUED',
    `ledgerCategoryIds` JSON NULL,
    `npwp` VARCHAR(32) NULL,
    `licenseNumber` VARCHAR(100) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `regulatory_adjustments` (
    `id` VARCHAR(191) NOT NULL,
    `year` INTEGER NOT NULL,
    `month` INTEGER NOT NULL,
    `type` VARCHAR(20) NOT NULL,
    `amount` INTEGER NOT NULL,
    `description` VARCHAR(255) NOT NULL,
    `invoiceNumber` VARCHAR(191) NULL,
    `createdBy` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `regulatory_adjustments_invoiceNumber_key`(`invoiceNumber`),
    INDEX `regulatory_adjustments_year_idx`(`year`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cron_history` (
    `id` VARCHAR(191) NOT NULL,
    `jobType` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,
    `duration` INTEGER NULL,
    `result` TEXT NULL,
    `error` TEXT NULL,

    INDEX `cron_history_jobType_idx`(`jobType`),
    INDEX `cron_history_status_idx`(`status`),
    INDEX `cron_history_startedAt_idx`(`startedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cron_schedule_config` (
    `jobType` VARCHAR(191) NOT NULL,
    `schedule` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `updatedAt` DATETIME(3) NOT NULL,
    `updatedBy` VARCHAR(191) NULL,

    PRIMARY KEY (`jobType`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radius_sync_queue` (
    `id` VARCHAR(191) NOT NULL,
    `pppoe_user_id` VARCHAR(191) NOT NULL,
    `username` VARCHAR(64) NOT NULL,
    `sync_type` VARCHAR(32) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `retry_count` INTEGER NOT NULL DEFAULT 0,
    `max_retries` INTEGER NOT NULL DEFAULT 5,
    `last_error` TEXT NULL,
    `last_attempt_at` DATETIME(3) NULL,
    `next_retry_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,
    `failed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `radius_sync_queue_status_idx`(`status`),
    INDEX `radius_sync_queue_next_retry_at_idx`(`next_retry_at`),
    INDEX `radius_sync_queue_pppoe_user_id_idx`(`pppoe_user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `external_task` (
    `id` VARCHAR(191) NOT NULL,
    `entity_type` VARCHAR(32) NOT NULL,
    `entity_id` VARCHAR(191) NOT NULL,
    `operation` VARCHAR(32) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `retry_count` INTEGER NOT NULL DEFAULT 0,
    `max_retries` INTEGER NOT NULL DEFAULT 5,
    `payload` JSON NOT NULL,
    `result` TEXT NULL,
    `last_error` TEXT NULL,
    `last_attempt_at` DATETIME(3) NULL,
    `next_retry_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,
    `failed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `external_task_status_idx`(`status`),
    INDEX `external_task_next_retry_at_idx`(`next_retry_at`),
    INDEX `external_task_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    UNIQUE INDEX `external_task_entity_type_entity_id_operation_key`(`entity_type`, `entity_id`, `operation`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cron_lock` (
    `job_key` VARCHAR(64) NOT NULL,
    `owner_token` VARCHAR(64) NOT NULL,
    `acquired_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expires_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`job_key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_servers` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `ipAddress` VARCHAR(191) NOT NULL,
    `latitude` DOUBLE NOT NULL,
    `longitude` DOUBLE NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `routerId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `network_servers_routerId_idx`(`routerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_olts` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `ipAddress` VARCHAR(191) NOT NULL,
    `latitude` DOUBLE NOT NULL,
    `longitude` DOUBLE NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `followRoad` BOOLEAN NOT NULL DEFAULT false,
    `customRouteWaypoints` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `vendor` VARCHAR(191) NULL DEFAULT 'huawei',
    `model` VARCHAR(191) NULL,
    `firmwareVersion` VARCHAR(191) NULL,
    `snmpEnabled` BOOLEAN NOT NULL DEFAULT true,
    `snmpCommunity` VARCHAR(191) NOT NULL DEFAULT 'public',
    `snmpWriteCommunity` VARCHAR(100) NULL,
    `snmpPort` INTEGER NOT NULL DEFAULT 161,
    `telnetEnabled` BOOLEAN NOT NULL DEFAULT false,
    `telnetPort` INTEGER NOT NULL DEFAULT 23,
    `webPort` INTEGER NOT NULL DEFAULT 80,
    `sshEnabled` BOOLEAN NOT NULL DEFAULT false,
    `sshPort` INTEGER NOT NULL DEFAULT 22,
    `username` VARCHAR(191) NULL,
    `password` VARCHAR(191) NULL,
    `monitoringEnabled` BOOLEAN NOT NULL DEFAULT false,
    `pollingInterval` INTEGER NOT NULL DEFAULT 300,
    `lastPollAt` DATETIME(3) NULL,
    `isOnline` BOOLEAN NOT NULL DEFAULT false,
    `uptime` BIGINT NOT NULL DEFAULT 0,
    `temperature` DOUBLE NULL,
    `cpuUsage` DOUBLE NULL,
    `memoryUsage` DOUBLE NULL,
    `totalOnu` INTEGER NOT NULL DEFAULT 0,
    `onlineOnu` INTEGER NOT NULL DEFAULT 0,
    `offlineOnu` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `olt_onu_status` (
    `id` VARCHAR(191) NOT NULL,
    `oltId` VARCHAR(191) NOT NULL,
    `onuIndex` INTEGER NOT NULL DEFAULT 0,
    `frame` INTEGER NOT NULL DEFAULT 0,
    `slot` INTEGER NOT NULL DEFAULT 0,
    `port` INTEGER NOT NULL,
    `onuId` INTEGER NOT NULL,
    `macAddress` VARCHAR(191) NULL,
    `serialNumber` VARCHAR(191) NULL,
    `onuType` VARCHAR(191) NULL,
    `description` TEXT NULL,
    `status` ENUM('online', 'offline', 'dying_gasp', 'los', 'auth_failed') NOT NULL DEFAULT 'offline',
    `rxPower` DOUBLE NULL,
    `txPower` DOUBLE NULL,
    `distance` INTEGER NULL,
    `temperature` DOUBLE NULL,
    `voltage` DOUBLE NULL,
    `biasCurrent` DOUBLE NULL,
    `lastDeregReason` VARCHAR(191) NULL,
    `ipAddress` VARCHAR(191) NULL,
    `vlanId` INTEGER NULL,
    `bandwidthUp` BIGINT NOT NULL DEFAULT 0,
    `bandwidthDown` BIGINT NOT NULL DEFAULT 0,
    `customerId` VARCHAR(191) NULL,
    `firstSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NULL,
    `lastOfflineAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `olt_onu_status_oltId_idx`(`oltId`),
    INDEX `olt_onu_status_status_idx`(`status`),
    INDEX `olt_onu_status_serialNumber_idx`(`serialNumber`),
    INDEX `olt_onu_status_macAddress_idx`(`macAddress`),
    INDEX `olt_onu_status_customerId_idx`(`customerId`),
    UNIQUE INDEX `olt_onu_status_oltId_frame_slot_port_onuId_key`(`oltId`, `frame`, `slot`, `port`, `onuId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `olt_performance_metrics` (
    `id` VARCHAR(191) NOT NULL,
    `oltId` VARCHAR(191) NOT NULL,
    `cpuUsage` DOUBLE NULL,
    `memoryUsage` DOUBLE NULL,
    `temperature` DOUBLE NULL,
    `uptime` BIGINT NULL,
    `totalOnu` INTEGER NOT NULL DEFAULT 0,
    `onlineOnu` INTEGER NOT NULL DEFAULT 0,
    `offlineOnu` INTEGER NOT NULL DEFAULT 0,
    `rxBytes` BIGINT NOT NULL DEFAULT 0,
    `txBytes` BIGINT NOT NULL DEFAULT 0,
    `rxErrors` BIGINT NOT NULL DEFAULT 0,
    `txErrors` BIGINT NOT NULL DEFAULT 0,
    `recordedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `olt_performance_metrics_oltId_idx`(`oltId`),
    INDEX `olt_performance_metrics_recordedAt_idx`(`recordedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `olt_alerts` (
    `id` VARCHAR(191) NOT NULL,
    `oltId` VARCHAR(191) NULL,
    `onuId` VARCHAR(191) NULL,
    `alertType` ENUM('olt_offline', 'olt_high_temp', 'onu_offline', 'low_signal', 'high_errors', 'dying_gasp', 'unauthorized_onu') NOT NULL DEFAULT 'onu_offline',
    `severity` ENUM('info', 'warning', 'critical') NOT NULL DEFAULT 'warning',
    `message` TEXT NOT NULL,
    `details` JSON NULL,
    `isResolved` BOOLEAN NOT NULL DEFAULT false,
    `resolvedAt` DATETIME(3) NULL,
    `resolvedBy` VARCHAR(191) NULL,
    `notifiedViaEmail` BOOLEAN NOT NULL DEFAULT false,
    `notifiedViaWhatsapp` BOOLEAN NOT NULL DEFAULT false,
    `emailSentAt` DATETIME(3) NULL,
    `whatsappSentAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `olt_alerts_oltId_idx`(`oltId`),
    INDEX `olt_alerts_onuId_idx`(`onuId`),
    INDEX `olt_alerts_alertType_idx`(`alertType`),
    INDEX `olt_alerts_severity_idx`(`severity`),
    INDEX `olt_alerts_isResolved_idx`(`isResolved`),
    INDEX `olt_alerts_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `olt_alert_settings` (
    `id` VARCHAR(191) NOT NULL,
    `oltId` VARCHAR(191) NULL,
    `alertType` VARCHAR(191) NOT NULL,
    `isEnabled` BOOLEAN NOT NULL DEFAULT true,
    `thresholdValue` DOUBLE NULL,
    `notifyEmail` BOOLEAN NOT NULL DEFAULT false,
    `notifyWhatsapp` BOOLEAN NOT NULL DEFAULT true,
    `emailRecipients` TEXT NULL,
    `whatsappRecipients` TEXT NULL,
    `cooldownMinutes` INTEGER NOT NULL DEFAULT 30,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `olt_alert_settings_oltId_idx`(`oltId`),
    INDEX `olt_alert_settings_alertType_idx`(`alertType`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `olt_monitoring_logs` (
    `id` VARCHAR(191) NOT NULL,
    `oltId` VARCHAR(191) NOT NULL,
    `logType` ENUM('poll', 'alert', 'command', 'error', 'reboot') NOT NULL DEFAULT 'poll',
    `message` TEXT NULL,
    `data` JSON NULL,
    `severity` ENUM('info', 'warning', 'error', 'critical') NOT NULL DEFAULT 'info',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `olt_monitoring_logs_oltId_idx`(`oltId`),
    INDEX `olt_monitoring_logs_logType_idx`(`logType`),
    INDEX `olt_monitoring_logs_severity_idx`(`severity`),
    INDEX `olt_monitoring_logs_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `olt_custom_alert_rules` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `oltId` VARCHAR(191) NULL,
    `isEnabled` BOOLEAN NOT NULL DEFAULT true,
    `priority` INTEGER NOT NULL DEFAULT 0,
    `conditions` JSON NOT NULL,
    `actions` JSON NOT NULL,
    `schedule` JSON NULL,
    `cooldownSeconds` INTEGER NOT NULL DEFAULT 900,
    `lastTriggeredAt` DATETIME(3) NULL,
    `triggerCount` INTEGER NOT NULL DEFAULT 0,
    `createdBy` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `olt_custom_alert_rules_oltId_idx`(`oltId`),
    INDEX `olt_custom_alert_rules_isEnabled_idx`(`isEnabled`),
    INDEX `olt_custom_alert_rules_priority_idx`(`priority`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_olt_routers` (
    `id` VARCHAR(191) NOT NULL,
    `oltId` VARCHAR(191) NOT NULL,
    `routerId` VARCHAR(191) NOT NULL,
    `uplinkPort` VARCHAR(191) NULL,
    `priority` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `network_olt_routers_oltId_idx`(`oltId`),
    INDEX `network_olt_routers_routerId_idx`(`routerId`),
    UNIQUE INDEX `network_olt_routers_oltId_routerId_key`(`oltId`, `routerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_odcs` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `latitude` DOUBLE NOT NULL,
    `longitude` DOUBLE NOT NULL,
    `oltId` VARCHAR(191) NOT NULL,
    `otbId` VARCHAR(191) NULL,
    `ponPort` INTEGER NOT NULL,
    `portCount` INTEGER NOT NULL DEFAULT 8,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `followRoad` BOOLEAN NOT NULL DEFAULT false,
    `customRouteWaypoints` JSON NULL,
    `fiberCableType` VARCHAR(191) NULL,
    `splitterConfig` JSON NULL,
    `incomingCableId` VARCHAR(191) NULL,
    `incomingCoreId` VARCHAR(191) NULL,
    `spliceTrayCount` INTEGER NOT NULL DEFAULT 2,
    `totalSpliceCapacity` INTEGER NOT NULL DEFAULT 48,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `network_odcs_oltId_idx`(`oltId`),
    INDEX `network_odcs_otbId_idx`(`otbId`),
    INDEX `network_odcs_incomingCableId_idx`(`incomingCableId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_odps` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `latitude` DOUBLE NOT NULL,
    `longitude` DOUBLE NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `followRoad` BOOLEAN NOT NULL DEFAULT false,
    `portCount` INTEGER NOT NULL DEFAULT 8,
    `oltId` VARCHAR(191) NULL,
    `ponPort` INTEGER NULL,
    `odcId` VARCHAR(191) NULL,
    `parentOdpId` VARCHAR(191) NULL,
    `childType` VARCHAR(191) NOT NULL DEFAULT 'standalone',
    `customRouteWaypoints` JSON NULL,
    `parentConnectionCore` INTEGER NULL,
    `splitterDiagram` JSON NULL,
    `splitterRatio` VARCHAR(191) NOT NULL DEFAULT '1:8',
    `splitterType` VARCHAR(191) NOT NULL DEFAULT 'PLC',
    `hierarchyLevel` INTEGER NOT NULL DEFAULT 0,
    `upstreamType` ENUM('OLT', 'OTB', 'JC', 'ODC', 'ODP_PARENT', 'ODP_SUB_PARENT') NULL,
    `upstreamId` VARCHAR(191) NULL,
    `maxChildLevel` INTEGER NOT NULL DEFAULT 2,
    `fbtRatioType` ENUM('even', 'uneven') NOT NULL DEFAULT 'even',
    `fbtTapLoss` DECIMAL(5, 2) NULL,
    `fbtThroughLoss` DECIMAL(5, 2) NULL,
    `incomingCableId` VARCHAR(191) NULL,
    `incomingCoreId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `network_odps_oltId_idx`(`oltId`),
    INDEX `network_odps_odcId_idx`(`odcId`),
    INDEX `network_odps_parentOdpId_idx`(`parentOdpId`),
    INDEX `network_odps_hierarchyLevel_idx`(`hierarchyLevel`),
    INDEX `network_odps_upstreamType_upstreamId_idx`(`upstreamType`, `upstreamId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `odp_customer_assignments` (
    `id` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `odpId` VARCHAR(191) NOT NULL,
    `portNumber` INTEGER NOT NULL,
    `distance` DOUBLE NULL,
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `odp_customer_assignments_customerId_key`(`customerId`),
    INDEX `odp_customer_assignments_customerId_idx`(`customerId`),
    INDEX `odp_customer_assignments_odpId_idx`(`odpId`),
    UNIQUE INDEX `odp_customer_assignments_odpId_portNumber_key`(`odpId`, `portNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `map_settings` (
    `id` VARCHAR(191) NOT NULL,
    `osrmApiUrl` VARCHAR(191) NOT NULL DEFAULT 'http://router.project-osrm.org',
    `followRoad` BOOLEAN NOT NULL DEFAULT false,
    `defaultLat` DOUBLE NOT NULL DEFAULT -7.071273611475302,
    `defaultLon` DOUBLE NOT NULL DEFAULT 108.04475042198051,
    `defaultZoom` INTEGER NOT NULL DEFAULT 13,
    `mapTheme` VARCHAR(191) NOT NULL DEFAULT 'default',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `genieacs_settings` (
    `id` VARCHAR(191) NOT NULL,
    `host` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `nbiSecurityAcknowledged` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notifications` (
    `id` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `message` TEXT NOT NULL,
    `link` VARCHAR(191) NULL,
    `isRead` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notifications_isRead_idx`(`isRead`),
    INDEX `notifications_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `push_broadcasts` (
    `id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `type` VARCHAR(191) NOT NULL DEFAULT 'broadcast',
    `targetType` VARCHAR(191) NOT NULL DEFAULT 'all',
    `targetIds` TEXT NULL,
    `sentCount` INTEGER NOT NULL DEFAULT 0,
    `failedCount` INTEGER NOT NULL DEFAULT 0,
    `sentBy` VARCHAR(191) NULL,
    `data` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `push_broadcasts_createdAt_idx`(`createdAt`),
    INDEX `push_broadcasts_type_idx`(`type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `agent_notifications` (
    `id` VARCHAR(191) NOT NULL,
    `agentId` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `message` TEXT NOT NULL,
    `link` VARCHAR(191) NULL,
    `isRead` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `agent_notifications_agentId_idx`(`agentId`),
    INDEX `agent_notifications_isRead_idx`(`isRead`),
    INDEX `agent_notifications_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_notification_reads` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `eventKey` VARCHAR(191) NOT NULL,
    `readAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_notification_reads_userId_idx`(`userId`),
    UNIQUE INDEX `customer_notification_reads_userId_eventKey_key`(`userId`, `eventKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `admin_users` (
    `id` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NULL,
    `password` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `role` ENUM('SUPER_ADMIN', 'FINANCE', 'CUSTOMER_SERVICE', 'TECHNICIAN', 'MARKETING', 'VIEWER', 'COLLECTOR') NOT NULL DEFAULT 'CUSTOMER_SERVICE',
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `phone` VARCHAR(191) NULL,
    `area_id` VARCHAR(191) NULL,
    `collector_router_ids` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `lastLogin` DATETIME(3) NULL,
    `twoFactorEnabled` BOOLEAN NOT NULL DEFAULT false,
    `twoFactorSecret` VARCHAR(255) NULL,

    UNIQUE INDEX `admin_users_username_key`(`username`),
    UNIQUE INDEX `admin_users_email_key`(`email`),
    INDEX `admin_users_username_idx`(`username`),
    INDEX `admin_users_email_idx`(`email`),
    INDEX `admin_users_role_idx`(`role`),
    INDEX `admin_users_area_id_idx`(`area_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `admin_push_tokens` (
    `id` VARCHAR(191) NOT NULL,
    `adminId` VARCHAR(191) NOT NULL,
    `token` VARCHAR(500) NOT NULL,
    `platform` VARCHAR(191) NOT NULL DEFAULT 'android',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `admin_push_tokens_token_key`(`token`),
    INDEX `admin_push_tokens_adminId_idx`(`adminId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `collector_push_tokens` (
    `id` VARCHAR(191) NOT NULL,
    `collectorId` VARCHAR(191) NOT NULL,
    `token` VARCHAR(500) NOT NULL,
    `platform` VARCHAR(191) NOT NULL DEFAULT 'android',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `collector_push_tokens_token_key`(`token`),
    INDEX `collector_push_tokens_collectorId_idx`(`collectorId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `technician_push_tokens` (
    `id` VARCHAR(191) NOT NULL,
    `technicianId` VARCHAR(191) NOT NULL,
    `token` VARCHAR(500) NOT NULL,
    `platform` VARCHAR(191) NOT NULL DEFAULT 'android',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `technician_push_tokens_token_key`(`token`),
    INDEX `technician_push_tokens_technicianId_idx`(`technicianId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `agent_push_tokens` (
    `id` VARCHAR(191) NOT NULL,
    `agentId` VARCHAR(191) NOT NULL,
    `token` VARCHAR(500) NOT NULL,
    `platform` VARCHAR(191) NOT NULL DEFAULT 'android',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `agent_push_tokens_token_key`(`token`),
    INDEX `agent_push_tokens_agentId_idx`(`agentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `collector_notifications` (
    `id` VARCHAR(191) NOT NULL,
    `collectorId` VARCHAR(191) NOT NULL,
    `type` VARCHAR(40) NOT NULL,
    `title` VARCHAR(160) NOT NULL,
    `message` VARCHAR(500) NOT NULL,
    `link` VARCHAR(200) NULL,
    `readAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `collector_notifications_collectorId_readAt_createdAt_idx`(`collectorId`, `readAt`, `createdAt`),
    INDEX `collector_notifications_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `collector_push_subscriptions` (
    `id` VARCHAR(191) NOT NULL,
    `collectorId` VARCHAR(191) NOT NULL,
    `endpoint` VARCHAR(500) NOT NULL,
    `p256dh` TEXT NOT NULL,
    `auth` TEXT NOT NULL,
    `expirationTime` DATETIME(3) NULL,
    `userAgent` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `lastUsedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `collector_push_subscriptions_endpoint_key`(`endpoint`),
    INDEX `collector_push_subscriptions_collectorId_isActive_idx`(`collectorId`, `isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `admin_push_subscriptions` (
    `id` VARCHAR(191) NOT NULL,
    `adminId` VARCHAR(191) NOT NULL,
    `endpoint` VARCHAR(500) NOT NULL,
    `p256dh` TEXT NOT NULL,
    `auth` TEXT NOT NULL,
    `expirationTime` DATETIME(3) NULL,
    `userAgent` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `lastUsedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `admin_push_subscriptions_endpoint_key`(`endpoint`),
    INDEX `admin_push_subscriptions_adminId_isActive_idx`(`adminId`, `isActive`),
    INDEX `admin_push_subscriptions_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `admin_two_factor_pending` (
    `id` VARCHAR(191) NOT NULL,
    `token` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `admin_two_factor_pending_token_key`(`token`),
    INDEX `admin_two_factor_pending_token_idx`(`token`),
    INDEX `admin_two_factor_pending_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `permissions` (
    `id` VARCHAR(191) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `category` VARCHAR(191) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `permissions_key_key`(`key`),
    INDEX `permissions_category_idx`(`category`),
    INDEX `permissions_key_idx`(`key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `role_permissions` (
    `id` VARCHAR(191) NOT NULL,
    `role` ENUM('SUPER_ADMIN', 'FINANCE', 'CUSTOMER_SERVICE', 'TECHNICIAN', 'MARKETING', 'VIEWER', 'COLLECTOR') NOT NULL,
    `permissionId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `role_permissions_role_idx`(`role`),
    INDEX `role_permissions_permissionId_idx`(`permissionId`),
    UNIQUE INDEX `role_permissions_role_permissionId_key`(`role`, `permissionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_permissions` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `permissionId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_permissions_userId_idx`(`userId`),
    INDEX `user_permissions_permissionId_idx`(`permissionId`),
    UNIQUE INDEX `user_permissions_userId_permissionId_key`(`userId`, `permissionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `manual_payments` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(10, 2) NOT NULL,
    `paymentDate` DATETIME(3) NOT NULL,
    `bankName` VARCHAR(191) NOT NULL,
    `accountNumber` VARCHAR(191) NULL,
    `accountName` VARCHAR(191) NOT NULL,
    `receiptImage` VARCHAR(191) NULL,
    `notes` TEXT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `approvedBy` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `rejectionReason` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `manual_payments_userId_idx`(`userId`),
    INDEX `manual_payments_invoiceId_idx`(`invoiceId`),
    INDEX `manual_payments_status_idx`(`status`),
    INDEX `manual_payments_paymentDate_idx`(`paymentDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ont_removals` (
    `id` VARCHAR(191) NOT NULL,
    `username` VARCHAR(64) NOT NULL,
    `collector_id` VARCHAR(191) NULL,
    `notes` TEXT NULL,
    `removedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ont_removals_collector_id_idx`(`collector_id`),
    INDEX `ont_removals_username_idx`(`username`),
    INDEX `ont_removals_removedAt_idx`(`removedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ont_removal_tasks` (
    `id` VARCHAR(191) NOT NULL,
    `username` VARCHAR(64) NOT NULL,
    `assigned_technician_id` VARCHAR(191) NULL,
    `assigned_collector_id` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `reason` TEXT NULL,
    `created_by_id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `completedAt` DATETIME(3) NULL,
    `completedNotes` TEXT NULL,
    `cancelReason` TEXT NULL,
    `cancelled_by` VARCHAR(191) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `completed_by_id` VARCHAR(191) NULL,
    `completed_by_role` VARCHAR(20) NULL,

    INDEX `ont_removal_tasks_assigned_technician_id_idx`(`assigned_technician_id`),
    INDEX `ont_removal_tasks_assigned_collector_id_idx`(`assigned_collector_id`),
    INDEX `ont_removal_tasks_status_idx`(`status`),
    INDEX `ont_removal_tasks_username_idx`(`username`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `collector_settlement_confirmations` (
    `id` VARCHAR(191) NOT NULL,
    `collector_id` VARCHAR(191) NOT NULL,
    `date` VARCHAR(10) NOT NULL,
    `confirmed_by` VARCHAR(191) NOT NULL,
    `confirmedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `collector_settlement_confirmations_collector_id_idx`(`collector_id`),
    INDEX `collector_settlement_confirmations_date_idx`(`date`),
    UNIQUE INDEX `collector_settlement_confirmations_collector_id_date_key`(`collector_id`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_proofs` (
    `id` VARCHAR(191) NOT NULL,
    `invoice_id` VARCHAR(191) NOT NULL,
    `username` VARCHAR(64) NOT NULL,
    `amount` INTEGER NOT NULL,
    `proofImage` MEDIUMTEXT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `rejectReason` VARCHAR(255) NULL,
    `reviewed_by_id` VARCHAR(191) NULL,
    `reviewedAt` DATETIME(3) NULL,
    `collector_id` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `payment_proofs_invoice_id_idx`(`invoice_id`),
    INDEX `payment_proofs_username_idx`(`username`),
    INDEX `payment_proofs_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `backup_history` (
    `id` VARCHAR(191) NOT NULL,
    `filename` VARCHAR(191) NOT NULL,
    `filepath` VARCHAR(191) NULL,
    `filesize` BIGINT NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL,
    `method` VARCHAR(191) NOT NULL DEFAULT 'local',
    `error` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `backup_history_createdAt_idx`(`createdAt`),
    INDEX `backup_history_type_idx`(`type`),
    INDEX `backup_history_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `telegram_backup_settings` (
    `id` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `botToken` VARCHAR(191) NOT NULL,
    `chatId` VARCHAR(191) NOT NULL,
    `backupTopicId` VARCHAR(191) NULL,
    `healthTopicId` VARCHAR(191) NULL,
    `schedule` VARCHAR(191) NOT NULL DEFAULT 'daily',
    `scheduleTime` VARCHAR(191) NOT NULL DEFAULT '02:00',
    `keepLastN` INTEGER NOT NULL DEFAULT 7,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `telegram_bot_settings` (
    `id` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `botToken` VARCHAR(191) NOT NULL,
    `webhookSecret` VARCHAR(191) NOT NULL,
    `allowedChatIds` TEXT NULL,
    `enableRedaman` BOOLEAN NOT NULL DEFAULT true,
    `enableCekPelanggan` BOOLEAN NOT NULL DEFAULT true,
    `enableStart` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `activity_logs` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `username` VARCHAR(191) NOT NULL,
    `userRole` VARCHAR(191) NULL,
    `action` VARCHAR(191) NOT NULL,
    `description` TEXT NOT NULL,
    `module` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'success',
    `ipAddress` VARCHAR(191) NULL,
    `metadata` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `activity_logs_userId_idx`(`userId`),
    INDEX `activity_logs_module_idx`(`module`),
    INDEX `activity_logs_status_idx`(`status`),
    INDEX `activity_logs_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `email_settings` (
    `id` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `smtpHost` VARCHAR(191) NOT NULL DEFAULT 'smtp.gmail.com',
    `smtpPort` INTEGER NOT NULL DEFAULT 587,
    `smtpSecure` BOOLEAN NOT NULL DEFAULT false,
    `smtpUser` VARCHAR(191) NOT NULL,
    `smtpPassword` VARCHAR(191) NOT NULL,
    `fromEmail` VARCHAR(191) NOT NULL,
    `fromName` VARCHAR(191) NOT NULL DEFAULT 'RADIUS Notification',
    `notifyNewUser` BOOLEAN NOT NULL DEFAULT true,
    `notifyExpired` BOOLEAN NOT NULL DEFAULT true,
    `notifyInvoice` BOOLEAN NOT NULL DEFAULT true,
    `notifyPayment` BOOLEAN NOT NULL DEFAULT true,
    `reminderEnabled` BOOLEAN NOT NULL DEFAULT true,
    `reminderTime` VARCHAR(191) NOT NULL DEFAULT '09:00',
    `reminderDays` VARCHAR(191) NOT NULL DEFAULT '7,3,1',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `email_history` (
    `id` VARCHAR(191) NOT NULL,
    `toEmail` VARCHAR(191) NOT NULL,
    `toName` VARCHAR(191) NULL,
    `subject` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `status` VARCHAR(191) NOT NULL,
    `error` TEXT NULL,
    `sentAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `email_history_toEmail_idx`(`toEmail`),
    INDEX `email_history_status_idx`(`status`),
    INDEX `email_history_sentAt_idx`(`sentAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `email_templates` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `subject` VARCHAR(191) NOT NULL,
    `htmlBody` TEXT NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `email_templates_type_key`(`type`),
    INDEX `email_templates_type_idx`(`type`),
    INDEX `email_templates_isActive_idx`(`isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `genieacs_virtual_parameters` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `parameter` VARCHAR(191) NOT NULL,
    `expression` TEXT NOT NULL,
    `displayType` VARCHAR(191) NOT NULL DEFAULT 'card',
    `displayOrder` INTEGER NOT NULL DEFAULT 0,
    `icon` VARCHAR(191) NULL,
    `color` VARCHAR(191) NULL,
    `category` VARCHAR(191) NULL,
    `unit` VARCHAR(191) NULL,
    `showInSummary` BOOLEAN NOT NULL DEFAULT true,
    `description` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `genieacs_virtual_parameters_parameter_key`(`parameter`),
    INDEX `genieacs_virtual_parameters_isActive_idx`(`isActive`),
    INDEX `genieacs_virtual_parameters_category_idx`(`category`),
    INDEX `genieacs_virtual_parameters_displayOrder_idx`(`displayOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `genieacs_provisions` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `script` LONGTEXT NOT NULL,
    `description` TEXT NULL,
    `syncedAt` DATETIME(3) NULL,
    `syncError` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `genieacs_provisions_name_key`(`name`),
    INDEX `genieacs_provisions_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `genieacs_presets` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `weight` INTEGER NOT NULL DEFAULT 100,
    `channel` VARCHAR(191) NULL,
    `schedule` TEXT NULL,
    `events` TEXT NULL,
    `precondition` TEXT NULL,
    `provisions` TEXT NOT NULL,
    `description` TEXT NULL,
    `syncedAt` DATETIME(3) NULL,
    `syncError` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `genieacs_presets_name_key`(`name`),
    INDEX `genieacs_presets_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `genieacs_vp_scripts` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `script` LONGTEXT NOT NULL,
    `description` TEXT NULL,
    `syncedAt` DATETIME(3) NULL,
    `syncError` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `genieacs_vp_scripts_name_key`(`name`),
    INDEX `genieacs_vp_scripts_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `parameter_display_config` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `configType` ENUM('DEVICE_LIST', 'DEVICE_DETAIL') NOT NULL,
    `section` VARCHAR(100) NOT NULL,
    `parameterName` VARCHAR(191) NOT NULL,
    `label` VARCHAR(191) NOT NULL,
    `parameterPaths` JSON NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `displayOrder` INTEGER NOT NULL DEFAULT 0,
    `columnWidth` VARCHAR(50) NULL,
    `format` VARCHAR(50) NULL,
    `colorCoding` JSON NULL,
    `icon` VARCHAR(50) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `parameter_display_config_configType_idx`(`configType`),
    INDEX `parameter_display_config_section_idx`(`section`),
    INDEX `parameter_display_config_enabled_idx`(`enabled`),
    UNIQUE INDEX `parameter_display_config_configType_section_parameterName_key`(`configType`, `section`, `parameterName`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inventory_categories` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `inventory_categories_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inventory_suppliers` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `contactName` VARCHAR(191) NULL,
    `phone` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `address` TEXT NULL,
    `notes` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `inventory_suppliers_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inventory_items` (
    `id` VARCHAR(191) NOT NULL,
    `sku` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `categoryId` VARCHAR(191) NULL,
    `supplierId` VARCHAR(191) NULL,
    `unit` VARCHAR(191) NOT NULL DEFAULT 'pcs',
    `minimumStock` INTEGER NOT NULL DEFAULT 0,
    `currentStock` INTEGER NOT NULL DEFAULT 0,
    `purchasePrice` INTEGER NOT NULL DEFAULT 0,
    `sellingPrice` INTEGER NOT NULL DEFAULT 0,
    `location` VARCHAR(191) NULL,
    `notes` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `inventory_items_sku_key`(`sku`),
    INDEX `inventory_items_categoryId_idx`(`categoryId`),
    INDEX `inventory_items_supplierId_idx`(`supplierId`),
    INDEX `inventory_items_sku_idx`(`sku`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inventory_movements` (
    `id` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `movementType` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `previousStock` INTEGER NOT NULL,
    `newStock` INTEGER NOT NULL,
    `referenceNo` VARCHAR(191) NULL,
    `notes` TEXT NULL,
    `userId` VARCHAR(191) NULL,
    `userName` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `inventory_movements_itemId_idx`(`itemId`),
    INDEX `inventory_movements_movementType_idx`(`movementType`),
    INDEX `inventory_movements_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `technicians` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `phoneNumber` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NULL,
    `password` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `requireOtp` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `lastLoginAt` DATETIME(3) NULL,

    UNIQUE INDEX `technicians_phoneNumber_key`(`phoneNumber`),
    INDEX `technicians_phoneNumber_idx`(`phoneNumber`),
    INDEX `technicians_username_idx`(`username`),
    INDEX `technicians_isActive_idx`(`isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `installers` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `technician_id` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `installers_name_key`(`name`),
    UNIQUE INDEX `installers_technician_id_key`(`technician_id`),
    INDEX `installers_isActive_idx`(`isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `technician_otps` (
    `id` VARCHAR(191) NOT NULL,
    `technicianId` VARCHAR(191) NOT NULL,
    `phoneNumber` VARCHAR(191) NOT NULL,
    `otpCode` VARCHAR(191) NOT NULL,
    `isUsed` BOOLEAN NOT NULL DEFAULT false,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `technician_otps_technicianId_idx`(`technicianId`),
    INDEX `technician_otps_phoneNumber_idx`(`phoneNumber`),
    INDEX `technician_otps_otpCode_idx`(`otpCode`),
    INDEX `technician_otps_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `work_orders` (
    `id` VARCHAR(191) NOT NULL,
    `technicianId` VARCHAR(191) NULL,
    `customerName` VARCHAR(191) NOT NULL,
    `customerPhone` VARCHAR(191) NOT NULL,
    `customerAddress` TEXT NOT NULL,
    `issueType` VARCHAR(191) NOT NULL,
    `description` TEXT NOT NULL,
    `priority` VARCHAR(191) NOT NULL DEFAULT 'MEDIUM',
    `status` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
    `scheduledDate` DATETIME(3) NULL,
    `estimatedHours` DOUBLE NULL,
    `notes` TEXT NULL,
    `technicianNotes` TEXT NULL,
    `completedAt` DATETIME(3) NULL,
    `assignedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `work_orders_technicianId_idx`(`technicianId`),
    INDEX `work_orders_status_idx`(`status`),
    INDEX `work_orders_priority_idx`(`priority`),
    INDEX `work_orders_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tickets` (
    `id` VARCHAR(191) NOT NULL,
    `ticketNumber` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NULL,
    `customerName` VARCHAR(191) NOT NULL,
    `customerEmail` VARCHAR(191) NULL,
    `customerPhone` VARCHAR(191) NOT NULL,
    `subject` VARCHAR(191) NOT NULL,
    `description` TEXT NOT NULL,
    `categoryId` VARCHAR(191) NULL,
    `priority` VARCHAR(191) NOT NULL DEFAULT 'MEDIUM',
    `status` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
    `assignedToId` VARCHAR(191) NULL,
    `assignedToType` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `closedAt` DATETIME(3) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `lastResponseAt` DATETIME(3) NULL,
    `estimatedRepair` VARCHAR(255) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `locationTag` VARCHAR(500) NULL,
    `attachments` TEXT NULL,
    `areaId` VARCHAR(191) NULL,
    `areaName` VARCHAR(100) NULL,
    `targetTechnicianIds` TEXT NULL,

    UNIQUE INDEX `tickets_ticketNumber_key`(`ticketNumber`),
    INDEX `tickets_ticketNumber_idx`(`ticketNumber`),
    INDEX `tickets_customerId_idx`(`customerId`),
    INDEX `tickets_categoryId_idx`(`categoryId`),
    INDEX `tickets_status_idx`(`status`),
    INDEX `tickets_priority_idx`(`priority`),
    INDEX `tickets_assignedToId_idx`(`assignedToId`),
    INDEX `tickets_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ticket_messages` (
    `id` VARCHAR(191) NOT NULL,
    `ticketId` VARCHAR(191) NOT NULL,
    `senderType` VARCHAR(191) NOT NULL,
    `senderId` VARCHAR(191) NULL,
    `senderName` VARCHAR(191) NOT NULL,
    `message` TEXT NOT NULL,
    `isInternal` BOOLEAN NOT NULL DEFAULT false,
    `attachments` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ticket_messages_ticketId_idx`(`ticketId`),
    INDEX `ticket_messages_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ticket_categories` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `color` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ticket_categories_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `promo_banners` (
    `id` VARCHAR(191) NOT NULL,
    `imageUrl` VARCHAR(191) NOT NULL,
    `linkUrl` VARCHAR(191) NULL,
    `title` VARCHAR(191) NULL,
    `order` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `promo_banners_isActive_order_idx`(`isActive`, `order`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `suspend_requests` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `reason` TEXT NULL,
    `startDate` DATETIME(3) NOT NULL,
    `endDate` DATETIME(3) NOT NULL,
    `adminNotes` TEXT NULL,
    `requestedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `approvedAt` DATETIME(3) NULL,
    `approvedBy` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `suspend_requests_userId_idx`(`userId`),
    INDEX `suspend_requests_status_idx`(`status`),
    INDEX `suspend_requests_requestedAt_idx`(`requestedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `referral_rewards` (
    `id` VARCHAR(191) NOT NULL,
    `referrerId` VARCHAR(191) NOT NULL,
    `referredId` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `type` VARCHAR(191) NOT NULL DEFAULT 'FIRST_PAYMENT',
    `creditedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `referral_rewards_referrerId_idx`(`referrerId`),
    INDEX `referral_rewards_referredId_idx`(`referredId`),
    INDEX `referral_rewards_status_idx`(`status`),
    INDEX `referral_rewards_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `addon_types` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `description` VARCHAR(255) NULL,
    `price` INTEGER NOT NULL DEFAULT 0,
    `isRecurring` BOOLEAN NOT NULL DEFAULT true,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `addon_types_isActive_idx`(`isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customer_addons` (
    `id` VARCHAR(191) NOT NULL,
    `pppoe_user_id` VARCHAR(191) NOT NULL,
    `addon_type_id` VARCHAR(191) NOT NULL,
    `priceOverride` INTEGER NULL,
    `startDate` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `endDate` DATETIME(3) NULL,
    `notes` VARCHAR(255) NULL,
    `created_by_admin_id` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_addons_pppoe_user_id_idx`(`pppoe_user_id`),
    INDEX `customer_addons_addon_type_id_idx`(`addon_type_id`),
    INDEX `customer_addons_endDate_idx`(`endDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `invoice_addons` (
    `id` VARCHAR(191) NOT NULL,
    `invoice_id` VARCHAR(191) NOT NULL,
    `addon_type_id` VARCHAR(191) NULL,
    `addonName` VARCHAR(100) NOT NULL,
    `amount` INTEGER NOT NULL,

    INDEX `invoice_addons_invoice_id_idx`(`invoice_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_promises` (
    `id` VARCHAR(191) NOT NULL,
    `pppoe_user_id` VARCHAR(191) NOT NULL,
    `invoice_id` VARCHAR(191) NULL,
    `promiseDate` DATETIME(3) NOT NULL,
    `notes` TEXT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `created_by_admin_id` VARCHAR(191) NULL,
    `created_by_role` VARCHAR(191) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `payment_promises_pppoe_user_id_idx`(`pppoe_user_id`),
    INDEX `payment_promises_status_idx`(`status`),
    INDEX `payment_promises_promiseDate_status_idx`(`promiseDate`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_otbs` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `code` VARCHAR(100) NOT NULL,
    `latitude` DOUBLE NOT NULL,
    `longitude` DOUBLE NOT NULL,
    `address` TEXT NULL,
    `oltId` VARCHAR(191) NULL,
    `portCount` INTEGER NOT NULL DEFAULT 24,
    `usedPorts` INTEGER NOT NULL DEFAULT 0,
    `cableType` VARCHAR(100) NULL,
    `feederCable` VARCHAR(100) NULL,
    `hasSplitter` BOOLEAN NOT NULL DEFAULT true,
    `splitterRatio` VARCHAR(50) NULL,
    `coverageRadiusKm` DOUBLE NULL DEFAULT 3,
    `installDate` DATETIME(3) NULL,
    `status` VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    `notes` TEXT NULL,
    `metadata` JSON NULL,
    `incomingCableId` VARCHAR(191) NULL,
    `spliceTrayCount` INTEGER NOT NULL DEFAULT 1,
    `totalSpliceCapacity` INTEGER NOT NULL DEFAULT 24,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `network_otbs_code_key`(`code`),
    INDEX `network_otbs_code_idx`(`code`),
    INDEX `network_otbs_incomingCableId_idx`(`incomingCableId`),
    INDEX `network_otbs_oltId_idx`(`oltId`),
    INDEX `network_otbs_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fiber_cables` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(100) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `cableType` ENUM('GPON', 'ADSS', 'OPGW', 'Figure_8', 'Aerial', 'Underground', 'Indoor', 'SM_G652', 'SM_G657A1', 'SM_G657A2', 'MM_OM3', 'MM_OM4') NOT NULL DEFAULT 'SM_G652',
    `tubeCount` INTEGER NOT NULL,
    `coresPerTube` INTEGER NOT NULL,
    `totalCores` INTEGER NULL,
    `outerDiameter` DECIMAL(5, 2) NULL,
    `manufacturer` VARCHAR(100) NULL,
    `partNumber` VARCHAR(100) NULL,
    `status` ENUM('ACTIVE', 'INACTIVE', 'DAMAGED') NOT NULL DEFAULT 'ACTIVE',
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `fiber_cables_code_key`(`code`),
    INDEX `fiber_cables_cableType_idx`(`cableType`),
    INDEX `fiber_cables_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fiber_tubes` (
    `id` VARCHAR(191) NOT NULL,
    `cableId` VARCHAR(191) NOT NULL,
    `tubeNumber` INTEGER NOT NULL,
    `colorCode` VARCHAR(20) NOT NULL,
    `colorHex` VARCHAR(7) NOT NULL DEFAULT '#000000',
    `coreCount` INTEGER NOT NULL,
    `usedCores` INTEGER NOT NULL DEFAULT 0,
    `availableCores` INTEGER NULL,
    `status` ENUM('ACTIVE', 'DAMAGED', 'RESERVED') NOT NULL DEFAULT 'ACTIVE',
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `fiber_tubes_cableId_idx`(`cableId`),
    INDEX `fiber_tubes_status_idx`(`status`),
    UNIQUE INDEX `fiber_tubes_cableId_tubeNumber_key`(`cableId`, `tubeNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fiber_cores` (
    `id` VARCHAR(191) NOT NULL,
    `tubeId` VARCHAR(191) NOT NULL,
    `coreNumber` INTEGER NOT NULL,
    `colorCode` VARCHAR(20) NOT NULL,
    `colorHex` VARCHAR(7) NOT NULL DEFAULT '#000000',
    `status` ENUM('AVAILABLE', 'ASSIGNED', 'RESERVED', 'DAMAGED', 'DARK') NOT NULL DEFAULT 'AVAILABLE',
    `assignedToType` VARCHAR(50) NULL,
    `assignedToId` VARCHAR(191) NULL,
    `attenuation` DECIMAL(6, 3) NULL,
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `fiber_cores_assignedToId_idx`(`assignedToId`),
    INDEX `fiber_cores_assignedToType_idx`(`assignedToType`),
    INDEX `fiber_cores_status_idx`(`status`),
    INDEX `fiber_cores_tubeId_idx`(`tubeId`),
    UNIQUE INDEX `fiber_cores_tubeId_coreNumber_key`(`tubeId`, `coreNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `splice_points` (
    `id` VARCHAR(191) NOT NULL,
    `deviceType` ENUM('OTB', 'JOINT_CLOSURE', 'ODC', 'ODP') NOT NULL,
    `deviceId` VARCHAR(191) NOT NULL,
    `trayNumber` INTEGER NOT NULL DEFAULT 1,
    `incomingCoreId` VARCHAR(191) NOT NULL,
    `outgoingCoreId` VARCHAR(191) NOT NULL,
    `spliceType` ENUM('FUSION', 'MECHANICAL') NOT NULL DEFAULT 'FUSION',
    `insertionLoss` DECIMAL(5, 3) NULL,
    `reflectance` DECIMAL(5, 3) NULL,
    `spliceDate` DATETIME(3) NULL,
    `splicedBy` VARCHAR(191) NULL,
    `status` ENUM('ACTIVE', 'REPAIRED', 'DAMAGED') NOT NULL DEFAULT 'ACTIVE',
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `splice_points_deviceType_deviceId_idx`(`deviceType`, `deviceId`),
    INDEX `splice_points_incomingCoreId_idx`(`incomingCoreId`),
    INDEX `splice_points_outgoingCoreId_idx`(`outgoingCoreId`),
    INDEX `splice_points_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cable_segments` (
    `id` VARCHAR(191) NOT NULL,
    `cableId` VARCHAR(191) NOT NULL,
    `fromDeviceType` VARCHAR(50) NOT NULL,
    `fromDeviceId` VARCHAR(191) NOT NULL,
    `fromPort` INTEGER NULL,
    `toDeviceType` VARCHAR(50) NOT NULL,
    `toDeviceId` VARCHAR(191) NOT NULL,
    `toPort` INTEGER NULL,
    `lengthMeters` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `attenuationPerKm` DECIMAL(5, 3) NOT NULL DEFAULT 0.350,
    `calculatedAttenuation` DECIMAL(6, 3) NULL,
    `status` ENUM('ACTIVE', 'INACTIVE', 'DAMAGED') NOT NULL DEFAULT 'ACTIVE',
    `installDate` DATE NULL,
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `cable_segments_cableId_idx`(`cableId`),
    INDEX `cable_segments_fromDeviceType_fromDeviceId_idx`(`fromDeviceType`, `fromDeviceId`),
    INDEX `cable_segments_status_idx`(`status`),
    INDEX `cable_segments_toDeviceType_toDeviceId_idx`(`toDeviceType`, `toDeviceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `core_assignment_history` (
    `id` VARCHAR(191) NOT NULL,
    `coreId` VARCHAR(191) NOT NULL,
    `action` ENUM('ASSIGN', 'RELEASE', 'RESERVE', 'TRANSFER', 'DAMAGE', 'REPAIR') NOT NULL,
    `previousStatus` VARCHAR(50) NULL,
    `newStatus` VARCHAR(50) NOT NULL,
    `previousAssignedToType` VARCHAR(50) NULL,
    `previousAssignedToId` VARCHAR(191) NULL,
    `newAssignedToType` VARCHAR(50) NULL,
    `newAssignedToId` VARCHAR(191) NULL,
    `performedBy` VARCHAR(191) NULL,
    `reason` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `core_assignment_history_action_idx`(`action`),
    INDEX `core_assignment_history_coreId_idx`(`coreId`),
    INDEX `core_assignment_history_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_joint_closures` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `latitude` DOUBLE NOT NULL,
    `longitude` DOUBLE NOT NULL,
    `address` TEXT NULL,
    `cableType` VARCHAR(191) NOT NULL,
    `fiberCount` INTEGER NOT NULL,
    `connections` JSON NOT NULL,
    `hasSplitter` BOOLEAN NOT NULL DEFAULT false,
    `splitterRatio` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `installDate` DATETIME(3) NULL,
    `lastInspection` DATETIME(3) NULL,
    `followRoad` BOOLEAN NOT NULL DEFAULT true,
    `customRouteWaypoints` JSON NULL,
    `spliceTrayCount` INTEGER NOT NULL DEFAULT 4,
    `totalSpliceCapacity` INTEGER NOT NULL DEFAULT 96,
    `closureType` ENUM('INLINE', 'BRANCHING', 'TERMINAL') NOT NULL DEFAULT 'BRANCHING',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `network_joint_closures_code_key`(`code`),
    INDEX `network_joint_closures_closureType_idx`(`closureType`),
    INDEX `network_joint_closures_code_idx`(`code`),
    INDEX `network_joint_closures_status_idx`(`status`),
    INDEX `network_joint_closures_type_idx`(`type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_maintenance_history` (
    `id` VARCHAR(191) NOT NULL,
    `nodeType` VARCHAR(191) NOT NULL,
    `nodeId` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NULL,
    `action` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `performedBy` VARCHAR(191) NULL,
    `performedAt` DATETIME(3) NOT NULL,
    `notes` TEXT NULL,
    `metadata` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `network_maintenance_history_jobId_idx`(`jobId`),
    INDEX `network_maintenance_history_nodeId_idx`(`nodeId`),
    INDEX `network_maintenance_history_nodeType_idx`(`nodeType`),
    INDEX `network_maintenance_history_performedAt_idx`(`performedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_nodes` (
    `id` VARCHAR(191) NOT NULL,
    `type` ENUM('OLT', 'OTB', 'ODC', 'ODP', 'JOINT_CLOSURE') NOT NULL,
    `code` VARCHAR(100) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `latitude` DECIMAL(10, 8) NOT NULL,
    `longitude` DECIMAL(11, 8) NOT NULL,
    `address` TEXT NULL,
    `status` ENUM('active', 'inactive', 'maintenance', 'damaged') NULL DEFAULT 'active',
    `upstreamId` VARCHAR(191) NULL,
    `metadata` JSON NULL,
    `createdAt` DATETIME(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NULL,

    UNIQUE INDEX `network_nodes_code_key`(`code`),
    INDEX `network_nodes_code_idx`(`code`),
    INDEX `network_nodes_status_idx`(`status`),
    INDEX `network_nodes_type_idx`(`type`),
    INDEX `network_nodes_upstreamId_idx`(`upstreamId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `network_fiber_paths` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `pathNodes` JSON NOT NULL,
    `cableType` VARCHAR(191) NOT NULL,
    `usedCores` JSON NOT NULL,
    `length` DOUBLE NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `lastVerified` DATETIME(3) NULL,
    `verifiedBy` VARCHAR(191) NULL,
    `affectedCustomers` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `network_fiber_paths_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `radippool` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `pool_name` VARCHAR(30) NOT NULL,
    `framedipaddress` VARCHAR(15) NOT NULL,
    `nasipaddress` VARCHAR(15) NOT NULL DEFAULT '',
    `calledstationid` VARCHAR(30) NOT NULL DEFAULT '',
    `callingstationid` VARCHAR(30) NOT NULL DEFAULT '',
    `expiry_time` DATETIME(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
    `username` VARCHAR(64) NOT NULL DEFAULT '',
    `pool_key` VARCHAR(30) NOT NULL DEFAULT '',

    INDEX `radippool_pool_name_expiry_time_idx`(`pool_name`, `expiry_time`),
    INDEX `radippool_framedipaddress_idx`(`framedipaddress`),
    INDEX `radippool_nasipaddress_pool_key_framedipaddress_idx`(`nasipaddress`, `pool_key`, `framedipaddress`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `data_usage_by_period` (
    `username` VARCHAR(64) NOT NULL,
    `period_start` DATETIME(3) NOT NULL,
    `period_end` DATETIME(3) NULL,
    `acctinputoctets` BIGINT NULL,
    `acctoutputoctets` BIGINT NULL,

    INDEX `data_usage_by_period_period_start_idx`(`period_start`),
    INDEX `data_usage_by_period_period_end_idx`(`period_end`),
    PRIMARY KEY (`username`, `period_start`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cui` (
    `clientipaddress` VARCHAR(46) NOT NULL,
    `callingstationid` VARCHAR(50) NOT NULL,
    `username` VARCHAR(64) NOT NULL,
    `cui` VARCHAR(32) NOT NULL,
    `creationdate` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastaccounting` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`username`, `clientipaddress`, `callingstationid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `nasreload` (
    `nasipaddress` VARCHAR(15) NOT NULL,
    `reloadtime` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`nasipaddress`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payment_attempts` (
    `id` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `gateway` VARCHAR(191) NOT NULL,
    `amount` INTEGER NOT NULL,
    `gatewayAmount` INTEGER NULL,
    `status` ENUM('CREATED', 'PROCESSING', 'PENDING', 'PAID', 'FAILED', 'EXPIRED', 'CANCELLED') NOT NULL DEFAULT 'CREATED',
    `paymentToken` VARCHAR(191) NULL,
    `transactionId` VARCHAR(191) NULL,
    `paymentUrl` TEXT NULL,
    `snapToken` VARCHAR(191) NULL,
    `qrString` TEXT NULL,
    `mismatchFlagged` BOOLEAN NOT NULL DEFAULT false,
    `errorMessage` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `paidAt` DATETIME(3) NULL,
    `expiredAt` DATETIME(3) NULL,

    UNIQUE INDEX `payment_attempts_orderId_key`(`orderId`),
    INDEX `payment_attempts_invoiceId_idx`(`invoiceId`),
    INDEX `payment_attempts_status_idx`(`status`),
    INDEX `payment_attempts_gateway_idx`(`gateway`),
    INDEX `payment_attempts_transactionId_idx`(`transactionId`),
    INDEX `payment_attempts_mismatchFlagged_idx`(`mismatchFlagged`),
    INDEX `payment_attempts_invoiceId_status_idx`(`invoiceId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employees` (
    `id` VARCHAR(191) NOT NULL,
    `employeeType` VARCHAR(191) NOT NULL DEFAULT 'TECHNICIAN',
    `technician_id` VARCHAR(191) NULL,
    `admin_user_id` VARCHAR(191) NULL,
    `employee_code` VARCHAR(50) NULL,
    `position` VARCHAR(100) NULL,
    `join_date` DATE NULL,
    `supervisor_id` VARCHAR(191) NULL,
    `default_shift_id` VARCHAR(191) NULL,
    `tracking_enabled` BOOLEAN NOT NULL DEFAULT false,
    `face_ref_photo` VARCHAR(255) NULL,
    `face_ref_at` DATETIME(3) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `left_at` DATETIME(3) NULL,
    `notes` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `employees_technician_id_key`(`technician_id`),
    UNIQUE INDEX `employees_admin_user_id_key`(`admin_user_id`),
    INDEX `employees_employeeType_idx`(`employeeType`),
    INDEX `employees_is_active_idx`(`is_active`),
    INDEX `employees_supervisor_id_idx`(`supervisor_id`),
    INDEX `employees_default_shift_id_idx`(`default_shift_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tracking_consents` (
    `id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `version` VARCHAR(20) NOT NULL,
    `granted_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revoked_at` DATETIME(3) NULL,
    `device_info` VARCHAR(255) NULL,

    INDEX `tracking_consents_employee_id_idx`(`employee_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `work_locations` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `latitude` DOUBLE NOT NULL,
    `longitude` DOUBLE NOT NULL,
    `radius_meters` INTEGER NOT NULL DEFAULT 100,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `work_locations_is_active_idx`(`is_active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `technician_areas` (
    `id` VARCHAR(191) NOT NULL,
    `technicianId` VARCHAR(191) NOT NULL,
    `areaId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `technician_areas_technicianId_idx`(`technicianId`),
    INDEX `technician_areas_areaId_idx`(`areaId`),
    UNIQUE INDEX `technician_areas_technicianId_areaId_key`(`technicianId`, `areaId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `work_shifts` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `start_time` VARCHAR(5) NOT NULL,
    `end_time` VARCHAR(5) NOT NULL,
    `crosses_midnight` BOOLEAN NOT NULL DEFAULT false,
    `is_on_call` BOOLEAN NOT NULL DEFAULT false,
    `late_grace_minutes` INTEGER NOT NULL DEFAULT 15,
    `early_grace_minutes` INTEGER NOT NULL DEFAULT 15,
    `check_in_open_minutes` INTEGER NOT NULL DEFAULT 60,
    `require_photo` BOOLEAN NOT NULL DEFAULT true,
    `require_geofence` BOOLEAN NOT NULL DEFAULT false,
    `work_location_id` VARCHAR(191) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `work_shifts_is_active_idx`(`is_active`),
    INDEX `work_shifts_work_location_id_idx`(`work_location_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shift_roster` (
    `id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `shift_id` VARCHAR(191) NOT NULL,
    `work_date` DATE NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `shift_roster_work_date_idx`(`work_date`),
    INDEX `shift_roster_shift_id_idx`(`shift_id`),
    UNIQUE INDEX `shift_roster_employee_id_work_date_key`(`employee_id`, `work_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance` (
    `id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `work_date` DATE NOT NULL,
    `shift_id` VARCHAR(191) NULL,
    `shift_name` VARCHAR(100) NULL,
    `scheduled_start` DATETIME(3) NULL,
    `scheduled_end` DATETIME(3) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'PRESENT',
    `check_in_at` DATETIME(3) NULL,
    `check_in_lat` DOUBLE NULL,
    `check_in_lng` DOUBLE NULL,
    `check_in_accuracy` DOUBLE NULL,
    `check_in_distance` INTEGER NULL,
    `check_in_photo` VARCHAR(255) NULL,
    `check_out_at` DATETIME(3) NULL,
    `check_out_lat` DOUBLE NULL,
    `check_out_lng` DOUBLE NULL,
    `check_out_accuracy` DOUBLE NULL,
    `check_out_distance` INTEGER NULL,
    `check_out_photo` VARCHAR(255) NULL,
    `late_minutes` INTEGER NOT NULL DEFAULT 0,
    `early_leave_minutes` INTEGER NOT NULL DEFAULT 0,
    `work_minutes` INTEGER NOT NULL DEFAULT 0,
    `flags` JSON NULL,
    `source` VARCHAR(10) NOT NULL DEFAULT 'APP',
    `note` TEXT NULL,
    `corrected_by` VARCHAR(100) NULL,
    `corrected_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `attendance_work_date_idx`(`work_date`),
    INDEX `attendance_status_idx`(`status`),
    UNIQUE INDEX `attendance_employee_id_work_date_key`(`employee_id`, `work_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `location_pings` (
    `id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `attendance_id` VARCHAR(191) NOT NULL,
    `latitude` DOUBLE NOT NULL,
    `longitude` DOUBLE NOT NULL,
    `accuracy` DOUBLE NULL,
    `speed` DOUBLE NULL,
    `battery` INTEGER NULL,
    `is_mock` BOOLEAN NOT NULL DEFAULT false,
    `flag` VARCHAR(20) NULL,
    `recorded_at` DATETIME(3) NOT NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `location_pings_employee_id_recorded_at_idx`(`employee_id`, `recorded_at`),
    INDEX `location_pings_attendance_id_recorded_at_idx`(`attendance_id`, `recorded_at`),
    INDEX `location_pings_recorded_at_idx`(`recorded_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance_breaks` (
    `id` VARCHAR(191) NOT NULL,
    `attendance_id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `started_at` DATETIME(3) NOT NULL,
    `ended_at` DATETIME(3) NULL,

    INDEX `attendance_breaks_attendance_id_idx`(`attendance_id`),
    INDEX `attendance_breaks_employee_id_ended_at_idx`(`employee_id`, `ended_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `salary_profiles` (
    `id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `base_salary` INTEGER NOT NULL DEFAULT 0,
    `meal_per_day` INTEGER NOT NULL DEFAULT 0,
    `transport_per_day` INTEGER NOT NULL DEFAULT 0,
    `fixed_allowance` INTEGER NOT NULL DEFAULT 0,
    `absent_deduction_per_day` INTEGER NOT NULL DEFAULT 0,
    `late_deduction_per_minute` INTEGER NOT NULL DEFAULT 0,
    `note` VARCHAR(255) NULL,
    `updated_by` VARCHAR(100) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `salary_profiles_employee_id_key`(`employee_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payroll_periods` (
    `id` VARCHAR(191) NOT NULL,
    `month` VARCHAR(7) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
    `note` VARCHAR(255) NULL,
    `approved_by` VARCHAR(100) NULL,
    `approved_at` DATETIME(3) NULL,
    `paid_at` DATETIME(3) NULL,
    `created_by` VARCHAR(100) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `payroll_periods_month_key`(`month`),
    INDEX `payroll_periods_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payslips` (
    `id` VARCHAR(191) NOT NULL,
    `period_id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `employee_name` VARCHAR(100) NOT NULL,
    `scheduled_days` INTEGER NOT NULL DEFAULT 0,
    `present_days` INTEGER NOT NULL DEFAULT 0,
    `late_minutes` INTEGER NOT NULL DEFAULT 0,
    `leave_days` INTEGER NOT NULL DEFAULT 0,
    `absent_days` INTEGER NOT NULL DEFAULT 0,
    `unrecorded_days` INTEGER NOT NULL DEFAULT 0,
    `gross_amount` INTEGER NOT NULL DEFAULT 0,
    `deduction_amount` INTEGER NOT NULL DEFAULT 0,
    `net_amount` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `payslips_employee_id_idx`(`employee_id`),
    UNIQUE INDEX `payslips_period_id_employee_id_key`(`period_id`, `employee_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payslip_lines` (
    `id` VARCHAR(191) NOT NULL,
    `payslip_id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(10) NOT NULL,
    `code` VARCHAR(12) NOT NULL,
    `label` VARCHAR(120) NOT NULL,
    `amount` INTEGER NOT NULL,
    `ref_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `payslip_lines_payslip_id_idx`(`payslip_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cash_advances` (
    `id` VARCHAR(191) NOT NULL,
    `employee_id` VARCHAR(191) NOT NULL,
    `employee_name` VARCHAR(100) NOT NULL,
    `amount` INTEGER NOT NULL,
    `installments` INTEGER NOT NULL DEFAULT 1,
    `monthly_installment` INTEGER NOT NULL,
    `repaid_amount` INTEGER NOT NULL DEFAULT 0,
    `reason` VARCHAR(255) NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'REQUESTED',
    `source` VARCHAR(10) NOT NULL DEFAULT 'ADMIN',
    `requested_by` VARCHAR(100) NULL,
    `requested_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `decided_by` VARCHAR(100) NULL,
    `decided_at` DATETIME(3) NULL,
    `decision_note` VARCHAR(255) NULL,
    `disbursed_at` DATETIME(3) NULL,
    `settled_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `cash_advances_employee_id_status_idx`(`employee_id`, `status`),
    INDEX `cash_advances_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cash_advance_repayments` (
    `id` VARCHAR(191) NOT NULL,
    `advance_id` VARCHAR(191) NOT NULL,
    `payslip_id` VARCHAR(191) NULL,
    `amount` INTEGER NOT NULL,
    `source` VARCHAR(10) NOT NULL,
    `note` VARCHAR(255) NULL,
    `paid_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` VARCHAR(100) NULL,

    INDEX `cash_advance_repayments_payslip_id_idx`(`payslip_id`),
    UNIQUE INDEX `cash_advance_repayments_advance_id_payslip_id_key`(`advance_id`, `payslip_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `starlink_terminals` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `site` VARCHAR(120) NOT NULL,
    `kitNumber` VARCHAR(100) NULL,
    `endpointKey` VARCHAR(60) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `starlink_terminals_kitNumber_key`(`kitNumber`),
    UNIQUE INDEX `starlink_terminals_endpointKey_key`(`endpointKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `agent_sales` ADD CONSTRAINT `agent_sales_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `agents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `agent_deposits` ADD CONSTRAINT `agent_deposits_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `agents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `agents` ADD CONSTRAINT `agents_routerId_fkey` FOREIGN KEY (`routerId`) REFERENCES `nas`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hotspot_profiles` ADD CONSTRAINT `hotspot_profiles_voucherTemplateId_fkey` FOREIGN KEY (`voucherTemplateId`) REFERENCES `voucher_templates`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hotspot_vouchers` ADD CONSTRAINT `hotspot_vouchers_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `voucher_orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hotspot_vouchers` ADD CONSTRAINT `hotspot_vouchers_profileId_fkey` FOREIGN KEY (`profileId`) REFERENCES `hotspot_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hotspot_vouchers` ADD CONSTRAINT `hotspot_vouchers_routerId_fkey` FOREIGN KEY (`routerId`) REFERENCES `nas`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hotspot_vouchers` ADD CONSTRAINT `hotspot_vouchers_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `agents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `pppoe_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `vpn_clients` ADD CONSTRAINT `vpn_clients_vpnServerId_fkey` FOREIGN KEY (`vpnServerId`) REFERENCES `vpn_servers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `nas` ADD CONSTRAINT `nas_vpnClientId_fkey` FOREIGN KEY (`vpnClientId`) REFERENCES `vpn_clients`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_gatewayId_fkey` FOREIGN KEY (`gatewayId`) REFERENCES `payment_gateways`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `registration_requests` ADD CONSTRAINT `registration_requests_areaId_fkey` FOREIGN KEY (`areaId`) REFERENCES `pppoe_areas`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `registration_requests` ADD CONSTRAINT `registration_requests_profileId_fkey` FOREIGN KEY (`profileId`) REFERENCES `pppoe_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `registration_requests` ADD CONSTRAINT `registration_requests_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `registration_requests` ADD CONSTRAINT `registration_requests_pppoeUserId_fkey` FOREIGN KEY (`pppoeUserId`) REFERENCES `pppoe_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `pppoe_customers` ADD CONSTRAINT `pppoe_customers_areaId_fkey` FOREIGN KEY (`areaId`) REFERENCES `pppoe_areas`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `pppoe_users` ADD CONSTRAINT `pppoe_users_pppoe_customer_id_fkey` FOREIGN KEY (`pppoe_customer_id`) REFERENCES `pppoe_customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `pppoe_users` ADD CONSTRAINT `pppoe_users_profileId_fkey` FOREIGN KEY (`profileId`) REFERENCES `pppoe_profiles`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `pppoe_users` ADD CONSTRAINT `pppoe_users_areaId_fkey` FOREIGN KEY (`areaId`) REFERENCES `pppoe_areas`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `pppoe_users` ADD CONSTRAINT `pppoe_users_routerId_fkey` FOREIGN KEY (`routerId`) REFERENCES `nas`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `pppoe_users` ADD CONSTRAINT `pppoe_users_referred_by_id_fkey` FOREIGN KEY (`referred_by_id`) REFERENCES `pppoe_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `pppoe_users` ADD CONSTRAINT `pppoe_users_registered_by_technician_id_fkey` FOREIGN KEY (`registered_by_technician_id`) REFERENCES `technicians`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `pppoe_users` ADD CONSTRAINT `pppoe_users_installer_id_fkey` FOREIGN KEY (`installer_id`) REFERENCES `installers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `pppoe_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `voucher_orders` ADD CONSTRAINT `voucher_orders_profileId_fkey` FOREIGN KEY (`profileId`) REFERENCES `hotspot_profiles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `webhook_logs` ADD CONSTRAINT `webhook_logs_gatewayId_fkey` FOREIGN KEY (`gatewayId`) REFERENCES `payment_gateways`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `push_subscriptions` ADD CONSTRAINT `push_subscriptions_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_push_tokens` ADD CONSTRAINT `customer_push_tokens_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_app_notices` ADD CONSTRAINT `customer_app_notices_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `agent_push_subscriptions` ADD CONSTRAINT `agent_push_subscriptions_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `agents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technician_push_subscriptions` ADD CONSTRAINT `technician_push_subscriptions_technicianId_fkey` FOREIGN KEY (`technicianId`) REFERENCES `technicians`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `transactions` ADD CONSTRAINT `transactions_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `transaction_categories`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `transactions` ADD CONSTRAINT `transactions_pppoe_user_id_fkey` FOREIGN KEY (`pppoe_user_id`) REFERENCES `pppoe_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_servers` ADD CONSTRAINT `network_servers_routerId_fkey` FOREIGN KEY (`routerId`) REFERENCES `nas`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `olt_onu_status` ADD CONSTRAINT `olt_onu_status_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `olt_onu_status` ADD CONSTRAINT `olt_onu_status_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `pppoe_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `olt_performance_metrics` ADD CONSTRAINT `olt_performance_metrics_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `olt_alerts` ADD CONSTRAINT `olt_alerts_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `olt_alerts` ADD CONSTRAINT `olt_alerts_onuId_fkey` FOREIGN KEY (`onuId`) REFERENCES `olt_onu_status`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `olt_alert_settings` ADD CONSTRAINT `olt_alert_settings_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `olt_monitoring_logs` ADD CONSTRAINT `olt_monitoring_logs_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `olt_custom_alert_rules` ADD CONSTRAINT `olt_custom_alert_rules_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_olt_routers` ADD CONSTRAINT `network_olt_routers_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_olt_routers` ADD CONSTRAINT `network_olt_routers_routerId_fkey` FOREIGN KEY (`routerId`) REFERENCES `nas`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_odcs` ADD CONSTRAINT `network_odcs_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_odcs` ADD CONSTRAINT `network_odcs_otbId_fkey` FOREIGN KEY (`otbId`) REFERENCES `network_otbs`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_odps` ADD CONSTRAINT `network_odps_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_odps` ADD CONSTRAINT `network_odps_odcId_fkey` FOREIGN KEY (`odcId`) REFERENCES `network_odcs`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_odps` ADD CONSTRAINT `network_odps_parentOdpId_fkey` FOREIGN KEY (`parentOdpId`) REFERENCES `network_odps`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `odp_customer_assignments` ADD CONSTRAINT `odp_customer_assignments_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `odp_customer_assignments` ADD CONSTRAINT `odp_customer_assignments_odpId_fkey` FOREIGN KEY (`odpId`) REFERENCES `network_odps`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `agent_notifications` ADD CONSTRAINT `agent_notifications_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `agents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `admin_users` ADD CONSTRAINT `admin_users_area_id_fkey` FOREIGN KEY (`area_id`) REFERENCES `pppoe_areas`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `admin_push_tokens` ADD CONSTRAINT `admin_push_tokens_adminId_fkey` FOREIGN KEY (`adminId`) REFERENCES `admin_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `collector_push_tokens` ADD CONSTRAINT `collector_push_tokens_collectorId_fkey` FOREIGN KEY (`collectorId`) REFERENCES `admin_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `agent_push_tokens` ADD CONSTRAINT `agent_push_tokens_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `agents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `collector_notifications` ADD CONSTRAINT `collector_notifications_collectorId_fkey` FOREIGN KEY (`collectorId`) REFERENCES `admin_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `collector_push_subscriptions` ADD CONSTRAINT `collector_push_subscriptions_collectorId_fkey` FOREIGN KEY (`collectorId`) REFERENCES `admin_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `admin_push_subscriptions` ADD CONSTRAINT `admin_push_subscriptions_adminId_fkey` FOREIGN KEY (`adminId`) REFERENCES `admin_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_permissionId_fkey` FOREIGN KEY (`permissionId`) REFERENCES `permissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_permissions` ADD CONSTRAINT `user_permissions_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `admin_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_permissions` ADD CONSTRAINT `user_permissions_permissionId_fkey` FOREIGN KEY (`permissionId`) REFERENCES `permissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `manual_payments` ADD CONSTRAINT `manual_payments_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `manual_payments` ADD CONSTRAINT `manual_payments_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inventory_items` ADD CONSTRAINT `inventory_items_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `inventory_categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inventory_items` ADD CONSTRAINT `inventory_items_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `inventory_suppliers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_itemId_fkey` FOREIGN KEY (`itemId`) REFERENCES `inventory_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `installers` ADD CONSTRAINT `installers_technician_id_fkey` FOREIGN KEY (`technician_id`) REFERENCES `technicians`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technician_otps` ADD CONSTRAINT `technician_otps_technicianId_fkey` FOREIGN KEY (`technicianId`) REFERENCES `technicians`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `work_orders` ADD CONSTRAINT `work_orders_technicianId_fkey` FOREIGN KEY (`technicianId`) REFERENCES `technicians`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tickets` ADD CONSTRAINT `tickets_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `pppoe_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tickets` ADD CONSTRAINT `tickets_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `ticket_categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ticket_messages` ADD CONSTRAINT `ticket_messages_ticketId_fkey` FOREIGN KEY (`ticketId`) REFERENCES `tickets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `suspend_requests` ADD CONSTRAINT `suspend_requests_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `pppoe_users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `referral_rewards` ADD CONSTRAINT `referral_rewards_referrerId_fkey` FOREIGN KEY (`referrerId`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `referral_rewards` ADD CONSTRAINT `referral_rewards_referredId_fkey` FOREIGN KEY (`referredId`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_addons` ADD CONSTRAINT `customer_addons_pppoe_user_id_fkey` FOREIGN KEY (`pppoe_user_id`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_addons` ADD CONSTRAINT `customer_addons_addon_type_id_fkey` FOREIGN KEY (`addon_type_id`) REFERENCES `addon_types`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `invoice_addons` ADD CONSTRAINT `invoice_addons_invoice_id_fkey` FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `invoice_addons` ADD CONSTRAINT `invoice_addons_addon_type_id_fkey` FOREIGN KEY (`addon_type_id`) REFERENCES `addon_types`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_promises` ADD CONSTRAINT `payment_promises_pppoe_user_id_fkey` FOREIGN KEY (`pppoe_user_id`) REFERENCES `pppoe_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `network_otbs` ADD CONSTRAINT `network_otbs_oltId_fkey` FOREIGN KEY (`oltId`) REFERENCES `network_olts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `fiber_tubes` ADD CONSTRAINT `fiber_tubes_cableId_fkey` FOREIGN KEY (`cableId`) REFERENCES `fiber_cables`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `fiber_cores` ADD CONSTRAINT `fiber_cores_tubeId_fkey` FOREIGN KEY (`tubeId`) REFERENCES `fiber_tubes`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `splice_points` ADD CONSTRAINT `splice_points_incomingCoreId_fkey` FOREIGN KEY (`incomingCoreId`) REFERENCES `fiber_cores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `splice_points` ADD CONSTRAINT `splice_points_outgoingCoreId_fkey` FOREIGN KEY (`outgoingCoreId`) REFERENCES `fiber_cores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cable_segments` ADD CONSTRAINT `cable_segments_cableId_fkey` FOREIGN KEY (`cableId`) REFERENCES `fiber_cables`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `core_assignment_history` ADD CONSTRAINT `core_assignment_history_coreId_fkey` FOREIGN KEY (`coreId`) REFERENCES `fiber_cores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payment_attempts` ADD CONSTRAINT `payment_attempts_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_default_shift_id_fkey` FOREIGN KEY (`default_shift_id`) REFERENCES `work_shifts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tracking_consents` ADD CONSTRAINT `tracking_consents_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technician_areas` ADD CONSTRAINT `technician_areas_areaId_fkey` FOREIGN KEY (`areaId`) REFERENCES `pppoe_areas`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `work_shifts` ADD CONSTRAINT `work_shifts_work_location_id_fkey` FOREIGN KEY (`work_location_id`) REFERENCES `work_locations`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shift_roster` ADD CONSTRAINT `shift_roster_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shift_roster` ADD CONSTRAINT `shift_roster_shift_id_fkey` FOREIGN KEY (`shift_id`) REFERENCES `work_shifts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payslips` ADD CONSTRAINT `payslips_period_id_fkey` FOREIGN KEY (`period_id`) REFERENCES `payroll_periods`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payslip_lines` ADD CONSTRAINT `payslip_lines_payslip_id_fkey` FOREIGN KEY (`payslip_id`) REFERENCES `payslips`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cash_advance_repayments` ADD CONSTRAINT `cash_advance_repayments_advance_id_fkey` FOREIGN KEY (`advance_id`) REFERENCES `cash_advances`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

