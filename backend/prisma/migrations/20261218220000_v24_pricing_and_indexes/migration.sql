-- Preserve unpriced legacy orders. No historical amount is copied from a current profile.
ALTER TABLE voucher_orders
  ADD COLUMN IF NOT EXISTS snapshot_cost_price INT NULL,
  ADD COLUMN IF NOT EXISTS snapshot_selling_price INT NULL,
  ADD COLUMN IF NOT EXISTS snapshot_reseller_fee INT NULL;
CREATE INDEX IF NOT EXISTS idx_voucher_sale_router ON hotspot_vouchers(firstLoginAt,routerId);
CREATE INDEX IF NOT EXISTS agent_sales_voucherCode_idx ON agent_sales(voucherCode);

-- 0_init already supplied this index. Only retire the V23 duplicate when both
-- names resolve to the identical full, ascending, non-unique BTREE definition.
CREATE INDEX IF NOT EXISTS hotspot_vouchers_status_expiresAt_idx ON hotspot_vouchers(status, expiresAt);
SET @verified_twins = (
  SELECT COUNT(*) FROM (
    SELECT INDEX_NAME FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hotspot_vouchers'
      AND INDEX_NAME IN ('idx_hotspot_vouchers_status_expires', 'hotspot_vouchers_status_expiresAt_idx')
    GROUP BY INDEX_NAME
    HAVING COUNT(*) = 2 AND MIN(NON_UNIQUE) = 1 AND COUNT(SUB_PART) = 0
      AND MIN(INDEX_TYPE) = 'BTREE' AND MAX(INDEX_TYPE) = 'BTREE'
      AND GROUP_CONCAT(CONCAT(COLUMN_NAME, ':', COLLATION) ORDER BY SEQ_IN_INDEX) = 'status:A,expiresAt:A'
  ) AS verified
);
SET @v24_index_sql = IF(@verified_twins = 2,
  'DROP INDEX idx_hotspot_vouchers_status_expires ON hotspot_vouchers', 'DO 0');
PREPARE v24_index FROM @v24_index_sql;
EXECUTE v24_index;
DEALLOCATE PREPARE v24_index;
