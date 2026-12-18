# تحديث حالة المرشح P0

هذا الملف سجل الجولة السابقة. راجع [تقرير تثبيت الجودة](STABILIZATION_REPORT_AR.md) وملفات الاختبارات والفرق الجديدة للحالة الحالية؛ لا تعتمد ادعاءات القبول السابقة بدل التقرير الجديد.

# نتائج الاختبارات الفعلية — حضرموت راديوس v1.1.0

## 1. الاختبارات الآلية المنفذة فعليًا في بيئة العمل (`node --test`)
- **بيئة التنفيذ**: Node.js `v18.20.4`
- **الحالة**: **نجاح كامل (29/29 اختبارًا ناجحًا، 0 فشل، 0 تخطي)**
- **الأمر المنفذ**:
  ```bash
  node --test backend/tests/p0-hardening-suite.test.mjs backend/tests/p0-behavioral-radius-and-vouchers.test.mjs backend/tests/p1-hardening-suite.test.mjs backend/tests/p2-hardening-suite.test.mjs backend/tests/p3-arabic-and-latin-inputs.test.mjs backend/tests/p4-mobile-fiber-and-portal-cookies.test.mjs
  ```

### المخرجات الفعلية (TAP)
```text
TAP version 13
# Subtest: P0.1-CentralPolicy: Strictly blocks RADIUS vouchers, unassigned vouchers, unknown ownership, User Manager, and RADIUS routers
ok 1 - P0.1-CentralPolicy: Strictly blocks RADIUS vouchers, unassigned vouchers, unknown ownership, User Manager, and RADIUS routers
  ---
  duration_ms: 1.897219
  ...
# Subtest: P0.4-QuotaMatrix: Exact 64-bit BigInt & Gigawords for all 14 mandatory sizes (100 MB .. 1 TB + Unlimited)
ok 2 - P0.4-QuotaMatrix: Exact 64-bit BigInt & Gigawords for all 14 mandatory sizes (100 MB .. 1 TB + Unlimited)
  ---
  duration_ms: 0.996187
  ...
# Subtest: P0.5-RadacctRetention: 90-day archived usage preserves exact remaining balance before & after cleanup
ok 3 - P0.5-RadacctRetention: 90-day archived usage preserves exact remaining balance before & after cleanup
  ---
  duration_ms: 0.447753
  ...
# Subtest: P0.3-VoucherModes: Creation & login normalization preserve all 3 modes (username_only, same, different)
ok 4 - P0.3-VoucherModes: Creation & login normalization preserve all 3 modes (username_only, same, different)
  ---
  duration_ms: 0.697962
  ...
# Subtest: P0.7-PortalCookie: extractPortalToken("customer", headers) extracts HttpOnly cookie and Bearer fallback
ok 5 - P0.7-PortalCookie: extractPortalToken("customer", headers) extracts HttpOnly cookie and Bearer fallback
  ---
  duration_ms: 1.452063
  ...
# Subtest: P0-Quota: 25 GiB mandatory scenario (10 GiB used -> 15 GiB left -> reconnect -> stale/dup packets -> exhaustion)
ok 6 - P0-Quota: 25 GiB mandatory scenario (10 GiB used -> 15 GiB left -> reconnect -> stale/dup packets -> exhaustion)
  ---
  duration_ms: 1.836526
  ...
# Subtest: P0-Quota: >150 GiB (160 GiB) 64-bit Gigawords accuracy without 32-bit overflow
ok 7 - P0-Quota: >150 GiB (160 GiB) 64-bit Gigawords accuracy without 32-bit overflow
  ---
  duration_ms: 0.240852
  ...
# Subtest: P0-Auth: Preserves exact separate password (different mode) and enforces distinct expiry reasons
ok 8 - P0-Auth: Preserves exact separate password (different mode) and enforces distinct expiry reasons
  ---
  duration_ms: 0.40383
  ...
# Subtest: P0-Guard: Strictly blocks MikroTik local Hotspot user writes for RADIUS routers
ok 9 - P0-Guard: Strictly blocks MikroTik local Hotspot user writes for RADIUS routers
  ---
  duration_ms: 0.26693
  ...
# Subtest: P0-Security: Anti-IP-spoofing extraction & bounded rate limiter eviction
ok 10 - P0-Security: Anti-IP-spoofing extraction & bounded rate limiter eviction
  ---
  duration_ms: 0.685565
  ...
# Subtest: P0-Security: CORS policy never pairs wildcard origin with credentials
ok 11 - P0-Security: CORS policy never pairs wildcard origin with credentials
  ---
  duration_ms: 0.378405
  ...
# Subtest: P0-Regression: Source-level security, FreeRADIUS, and Fiber removal contracts
ok 12 - P0-Regression: Source-level security, FreeRADIUS, and Fiber removal contracts
  ---
  duration_ms: 1.451075
  ...
# Subtest: P1-LoginModes: Normalizes Arabic-Indic & Persian digits in username only while preserving password verbatim
ok 13 - P1-LoginModes: Normalizes Arabic-Indic & Persian digits in username only while preserving password verbatim
  ---
  duration_ms: 1.38383
  ...
# Subtest: P1-NAS-Diagnostics: API success NEVER marks RADIUS as connected when RADIUS auth is untested/down
ok 14 - P1-NAS-Diagnostics: API success NEVER marks RADIUS as connected when RADIUS auth is untested/down
  ---
  duration_ms: 0.454736
  ...
# Subtest: P1-XSS: sanitizeHtml strips script tags, event handlers, and javascript: URIs
ok 15 - P1-XSS: sanitizeHtml strips script tags, event handlers, and javascript: URIs
  ---
  duration_ms: 1.71532
  ...
# Subtest: P1-Hardening: db/client fatal uncaughtException handling, SQL indexes, CI concurrency, and XSS wiring
ok 16 - P1-Hardening: db/client fatal uncaughtException handling, SQL indexes, CI concurrency, and XSS wiring
  ---
  duration_ms: 1.209167
  ...
# Subtest: P2-AuthCookie: Issues HttpOnly SameSite=Lax Secure cookies and supports Cookie-first + Bearer fallback
ok 17 - P2-AuthCookie: Issues HttpOnly SameSite=Lax Secure cookies and supports Cookie-first + Bearer fallback
  ---
  duration_ms: 1.207634
  ...
# Subtest: P2-CronAndWg: radacct_retention wired in cron route & vps-wg-peer hardened with execFile
ok 18 - P2-CronAndWg: radacct_retention wired in cron route & vps-wg-peer hardened with execFile
  ---
  duration_ms: 0.471607
  ...
# Subtest: Root layout sets Arabic lang="ar" and dir="rtl" by default
ok 19 - Root layout sets Arabic lang="ar" and dir="rtl" by default
  ---
  duration_ms: 1.781977
  ...
# Subtest: ClientProviders dynamically syncs html lang and dir with locale
ok 20 - ClientProviders dynamically syncs html lang and dir with locale
  ---
  duration_ms: 0.295371
  ...
# Subtest: Global CSS forces LTR direction on technical and English input fields inside RTL pages
ok 21 - Global CSS forces LTR direction on technical and English input fields inside RTL pages
  ---
  duration_ms: 0.591834
  ...
# Subtest: latin-input helper preserves English letters and digits while normalizing Arabic-Indic numerals
ok 22 - latin-input helper preserves English letters and digits while normalizing Arabic-Indic numerals
  ---
  duration_ms: 0.305307
  ...
# Subtest: Admin voucher creation page uses LTR English inputs and Arabic labels with English examples
ok 23 - Admin voucher creation page uses LTR English inputs and Arabic labels with English examples
  ---
  duration_ms: 0.781635
  ...
# Subtest: Backend hotspot voucher service allows English ASCII prefix/batchCode and normalizes Arabic numerals
ok 24 - Backend hotspot voucher service allows English ASCII prefix/batchCode and normalizes Arabic numerals
  ---
  duration_ms: 0.272213
  ...
# Subtest: Flutter admin and agent voucher creation screens support Arabic labels and LTR English inputs
ok 25 - Flutter admin and agent voucher creation screens support Arabic labels and LTR English inputs
  ---
  duration_ms: 0.590227
  ...
# Subtest: No broken hybrid "لم ada" strings remain in frontend, backend API, or mobile apps
ok 26 - No broken hybrid "لم ada" strings remain in frontend, backend API, or mobile apps
  ---
  duration_ms: 1.240689
  ...
# Subtest: Dedicated Flutter Fiber/OLT/GenieACS screens are deleted
ok 27 - Dedicated Flutter Fiber/OLT/GenieACS screens are deleted
  ---
  duration_ms: 1.459253
  ...
# Subtest: Flutter Admin and Technician menus contain no Fiber/OLT/ODC/ODP/GenieACS options
ok 28 - Flutter Admin and Technician menus contain no Fiber/OLT/ODC/ODP/GenieACS options
  ---
  duration_ms: 1.80929
  ...
# Subtest: Customer and Agent portal login/logout routes wire HttpOnly session cookies
ok 29 - Customer and Agent portal login/logout routes wire HttpOnly session cookies
  ---
  duration_ms: 0.424761
  ...
1..29
# tests 29
# suites 0
# pass 29
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1212.461858
```

## 2. الاختبارات غير المنفذة (تتطلب بيئة خارجية غير متوفرة في صندوق العمل)
لم يتم اختلاق أي نتائج للبنود التالية وتُصنّف صراحةً كـ **غير منفذة / تحتاج إلى اختبار ميداني**:
- `pnpm typecheck` و`pnpm build` (لا يتوفر `pnpm` أو `node_modules` في البيئة المعزولة).
- اختبارات `MariaDB` و`prisma migrate deploy` واختبارات التكامل مع قاعدة البيانات الحية.
- مختبر `FreeRADIUS` و`MikroTik RouterOS v6/v7` (LAN / VPN / Hotspot / PPPoE / CoA / Disconnect).
- اختبار الترقية اليدوية الآمنة المتتالية على خادم `Debian` مع قناة `server-approved`.
- اختبارات الضغط التدريجية (100 – 5,000 مشترك).
- `flutter analyze` و`flutter test` وبناء وتوقيع ملفات APK لتطبيقات الهاتف الخمسة.
