-- Hadramout RADIUS — Non-Destructive Additive Migration
-- 1. Persistent cumulative radacct usage archive (protects voucher quotas across radacct retention pruning)
-- 2. Visual voucher template storage + profile linking (voucherTemplateId)
-- 3. Composite performance indexes on hotspot_vouchers

CREATE TABLE IF NOT EXISTS `radacct_usage_archive` (
  `username` VARCHAR(64) NOT NULL,
  `archived_input_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `archived_output_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `archived_total_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `archived_session_time` INT UNSIGNED NOT NULL DEFAULT 0,
  `archived_sessions_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `last_archived_radacct_id` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add visualConfig & backgroundImage to voucher_templates (idempotent on MariaDB 10.2+)
ALTER TABLE `voucher_templates`
  ADD COLUMN IF NOT EXISTS `visualConfig` JSON NULL AFTER `htmlTemplate`,
  ADD COLUMN IF NOT EXISTS `backgroundImage` LONGTEXT NULL AFTER `visualConfig`;

-- Link hotspot_profiles to voucher_templates (non-destructive nullable FK)
ALTER TABLE `hotspot_profiles`
  ADD COLUMN IF NOT EXISTS `voucherTemplateId` VARCHAR(191) NULL AFTER `usageDurationUnit`;

CREATE INDEX IF NOT EXISTS `hotspot_profiles_voucherTemplateId_idx`
  ON `hotspot_profiles` (`voucherTemplateId`);

-- Composite performance indexes on hotspot_vouchers
CREATE INDEX IF NOT EXISTS `hotspot_vouchers_status_expiresAt_idx`
  ON `hotspot_vouchers` (`status`, `expiresAt`);

CREATE INDEX IF NOT EXISTS `hotspot_vouchers_code_status_idx`
  ON `hotspot_vouchers` (`code`, `status`);
