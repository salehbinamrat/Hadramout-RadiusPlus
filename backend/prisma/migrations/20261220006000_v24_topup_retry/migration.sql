-- Existing requests have no retry key. Keep their identities and decisions intact.
ALTER TABLE `topup_requests`
    ADD COLUMN `requestKey` CHAR(64) NULL,
    ADD COLUMN `requestHash` CHAR(64) NULL,
    ADD UNIQUE INDEX `topup_requests_requestKey_key` (`requestKey`);
