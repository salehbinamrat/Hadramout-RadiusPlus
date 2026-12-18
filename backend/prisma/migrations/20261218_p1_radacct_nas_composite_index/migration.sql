-- Hadramout RADIUS — Non-Destructive Additive Migration (Phase 2 / P1)
-- Composite index on radacct for multi-NAS active session & online counts
-- without full table scans across multiple routers.

CREATE INDEX IF NOT EXISTS `radacct_nasipaddress_acctstoptime_acctupdatetime_idx`
  ON `radacct` (`nasipaddress`, `acctstoptime`, `acctupdatetime`);
