# Mobile connection package (12 acceptance tasks) — 2026-12-17
Base: 699a5229488d9e9b671f3f90c7b3fdea072086b7 (PR #17 passed its earlier checks). This cumulative branch preserves those changes; no new production release or merge.

Acceptance work: 1 URL validation; 2 LAN HTTPS/custom port; 3 API version contract; 4 Arabic HTTP status feedback; 5 clipboard error handling; 6 serialization of paste/probe; 7 scrollable confirmation; 8 existing functional tests; 9 role allowlist matching server; 10 JSON response content type; 11 distinct timeout and malformed-response feedback; 12 whitespace-only admin CSRF rejection.

Prior head passed APK, customer lab and workflow validation. New changes require final-head Flutter analyze/test, APK and customer lab; source review only so far. No bypass of TLS, no new dependencies, no changes to credentials or schema. Role contract reviewed in backend/src/lib/mobile-connection.ts, probe implementation and existing shared Flutter tests. QR camera, device login and deployment TLS remain separate field acceptance tasks. No claim of running new tests locally.
