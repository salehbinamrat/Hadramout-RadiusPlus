# Shared mobile connection readiness (C01/C02/C05, 2026-12-17)

Base: 07dd7fa6fb091f3643c10170a68d4f28f4d7aeac. Independent of the canonical main qualification. Scope: existing shared Flutter connection wizard used by the five roles; no backend, database, update worker, TLS policy, or dependencies changed.

- Reject empty userinfo delimiters, control/backslash characters, oversized input and ports outside 1–65535. Preserve valid LAN HTTPS origins and explicit non-default ports. Keep existing rejection of legacy upstream domains and HTTP pairing.
- Require integer API version in pairing and readiness contracts, as already emitted by the current backend. Distinguish rate limiting and service unavailability in Arabic; no credential submission or claim of successful login.
- Serialize clipboard and probe actions, surface clipboard errors, and make confirmation scrollable at narrow sizes.
- Extend existing functional origin/pairing/readiness tests, not separate duplicate test suites. Verify Flutter analyze/test and APK builds on the exact final head. No local Flutter execution or physical device claim; QR camera, TLS deployment, role login and field acceptance remain pending.

References reviewed: mobile/shared_ui existing connection/auth implementation and tests; backend/src/app/api/public/mobile-connection/route.ts (integer apiVersion and loginConfigured; 429/503); Dart Uri contract (https://api.dart.dev/dart-core/Uri-class.html) and Flutter AlertDialog scrollable property (https://api.flutter.dev/flutter/material/AlertDialog/scrollable.html) as documentation pointers, not independently fetched in this change. No third-party code imported.

Keep main frozen until current release candidate is qualified and approval gates are met. No production changes.
