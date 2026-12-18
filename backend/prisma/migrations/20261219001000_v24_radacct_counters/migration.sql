-- FreeRADIUS writes cumulative values via rlm_sql. Reordered interim
-- packets for the same accounting identity cannot reduce counters or reopen it.
CREATE TRIGGER IF NOT EXISTS hadramout_radacct_counters
BEFORE UPDATE ON radacct FOR EACH ROW
SET NEW.acctinputoctets = IF(OLD.acctuniqueid = NEW.acctuniqueid AND OLD.acctinputoctets IS NOT NULL,
      GREATEST(OLD.acctinputoctets, COALESCE(NEW.acctinputoctets,0)), NEW.acctinputoctets),
    NEW.acctoutputoctets = IF(OLD.acctuniqueid = NEW.acctuniqueid AND OLD.acctoutputoctets IS NOT NULL,
      GREATEST(OLD.acctoutputoctets, COALESCE(NEW.acctoutputoctets,0)), NEW.acctoutputoctets),
    NEW.acctsessiontime = IF(OLD.acctuniqueid = NEW.acctuniqueid AND OLD.acctsessiontime IS NOT NULL,
      GREATEST(OLD.acctsessiontime, COALESCE(NEW.acctsessiontime,0)), NEW.acctsessiontime),
    NEW.acctupdatetime = IF(OLD.acctuniqueid = NEW.acctuniqueid AND OLD.acctupdatetime IS NOT NULL,
      GREATEST(OLD.acctupdatetime, COALESCE(NEW.acctupdatetime,OLD.acctupdatetime)), NEW.acctupdatetime),
    NEW.acctstoptime = IF(OLD.acctuniqueid = NEW.acctuniqueid, COALESCE(OLD.acctstoptime, NEW.acctstoptime), NEW.acctstoptime);
