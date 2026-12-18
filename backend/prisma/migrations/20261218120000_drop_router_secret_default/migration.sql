-- Forward-only migration: drop insecure hardcoded RADIUS default secret ('secret123') from nas table.
-- Existing rows are preserved without rewriting prior migrations.
ALTER TABLE `nas` ALTER COLUMN `secret` DROP DEFAULT;
