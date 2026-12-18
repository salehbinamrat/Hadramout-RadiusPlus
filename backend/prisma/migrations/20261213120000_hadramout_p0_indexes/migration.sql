-- Hadramout RADIUS — Additive Non-Destructive Performance Indexes (MariaDB 10.6+ / 11.x)
-- Safe to run multiple times (idempotent) without dropping or altering existing data.

-- Speeds up per-voucher 64-bit quota aggregation and active-session counting in /api/radius/authorize
CREATE INDEX IF NOT EXISTS idx_radacct_user_stop_start
  ON radacct (username, acctstoptime, acctstarttime);

-- Speeds up radacct retention pruning for old closed sessions
CREATE INDEX IF NOT EXISTS idx_radacct_stoptime_id
  ON radacct (acctstoptime, radacctid);

-- Speeds up hotspot voucher expiry scans and active status filtering
CREATE INDEX IF NOT EXISTS idx_hotspot_vouchers_status_expires
  ON hotspot_vouchers (status, expiresAt);
