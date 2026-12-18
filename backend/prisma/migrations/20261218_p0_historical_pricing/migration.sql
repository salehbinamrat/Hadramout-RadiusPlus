-- Hadramout RADIUS — Non-Destructive Additive Migration
-- Preserve historical prices on vouchers and PPPoE subscriptions so future
-- package price edits never retroactively alter past sales or financial reports.

ALTER TABLE `hotspot_vouchers`
  ADD COLUMN IF NOT EXISTS `snapshot_cost_price` INT NULL,
  ADD COLUMN IF NOT EXISTS `snapshot_selling_price` INT NULL,
  ADD COLUMN IF NOT EXISTS `snapshot_reseller_fee` INT NULL;

ALTER TABLE `pppoe_users`
  ADD COLUMN IF NOT EXISTS `snapshot_monthly_price` INT NULL;
