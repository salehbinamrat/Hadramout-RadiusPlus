# First-login calendar session limit — field regression (2026-12-15)

Observed: a 24-hour calendar-validity profile with a 30-day usage allowance can receive a 30-day first session before post-auth persists expiry. The displayed router session limit was longer than the dashboard validity. This branch does not contain customer credentials or production addresses.

Reference: RFC 2865 §5.27, https://www.rfc-editor.org/rfc/rfc2865#section-5.27 (Session-Timeout is a maximum duration in whole seconds, four-octet integer). Applied directly to the existing authorize hook, without importing external code. Retain the existing 30-day month convention. No new dependency or database migration.

Changes: derive a provisional deadline before password verification without writing activation state; use the same calculation after successful authentication; preserve earlier preassigned expiration; do not reset an existing activated deadline; reject invalid finite values at authorization; keep the minimum of calendar validity and remaining usage via the existing quota evaluator.

Tests: behavioral regression for 24 hours versus 30 days, shorter usage, reconnect, expiry boundary, preassigned expiry, units, invalid data. CI results are pending until verified on the exact head.

Limits: post-auth persistence remains non-fatal in the existing FreeRADIUS configuration; concurrent activation and atomic financial writes are separate work. Real Access-Accept attributes, failure handling, simultaneous first requests and accounting on Debian/RouterOS v6/v7 must still be qualified. No production approval or deployment.
