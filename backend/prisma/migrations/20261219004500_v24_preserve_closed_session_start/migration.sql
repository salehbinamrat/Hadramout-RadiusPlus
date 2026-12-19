-- A delayed Start upsert can try to replace the start time of a session
-- whose Stop was already retained by hadramout_radacct_counters. Preserve
-- the original start for that closed identity, independent of trigger order.
CREATE TRIGGER IF NOT EXISTS hadramout_radacct_closed_start
BEFORE UPDATE ON radacct FOR EACH ROW
SET NEW.acctstarttime = IF(OLD.acctuniqueid = NEW.acctuniqueid
      AND OLD.acctstoptime IS NOT NULL AND OLD.acctstarttime IS NOT NULL,
      OLD.acctstarttime, NEW.acctstarttime);
