# تقرير التدقيق والتطوير الشامل — حضرموت راديوس (Hadramout RADIUS v5.52.0)

**تاريخ التنفيذ:** 13 ديسمبر 2026  
**المستودع المرجعي:** `Hadramout-RADUIS` (مبني على `5.51.0`)

## 1. تصنيف حالة الإنجاز بشفافية كاملة

### أ. مكتمل ومختبر (داخل بيئة الاختبار المحلية)
1. **محرك أرصدة RADIUS بدقة 64-bit والمحاسبة المتكررة (Idempotent)** (`backend/src/lib/radius-quota.ts`):
   - حساب دقيق للبايتات باستخدام `BigInt` ودمج `Acct-Input-Octets`/`Acct-Output-Octets` مع `Acct-Input-Gigawords`/`Acct-Output-Gigawords`.
   - تجميع متكرر (Idempotent High-Water-Mark) لكل جلسة بحيث لا يؤدي تكرار حزم المحاسبة أو وصول حزمة قديمة إلى خصم مزدوج أو استعادة رصيد مستهلك.
   - تقسيم الرصيد المتبقي إلى `Mikrotik-Total-Limit` و`Mikrotik-Total-Limit-Gigawords` للأرصدة التي تتجاوز 4 GiB و150 GiB.
   - اجتاز اختبار السيناريو الإلزامي (25 GiB → استهلاك 10 GiB → متبقي 15 GiB → إعادة اتصال → حزم مكررة وقديمة → نفاد الرصيد) وسيناريو 160 GiB.
2. **إصلاح حفظ كلمة المرور في المصادقة وتفريق أسباب الانتهاء** (`backend/src/app/api/radius/authorize/route.ts`):
   - معالجة الخلل الذي كان يفرض `Cleartext-Password = username` حتى في وضع `different` (اسم مستخدم وكلمة مرور مختلفان).
   - تفعيل الفحص الفعلي لـ `DATA_QUOTA_EXCEEDED` و`USAGE_DURATION_EXCEEDED` و`CALENDAR_EXPIRED` و`ADMIN_DISABLED` و`SIMULTANEOUS_LIMIT` مع رسائل رفض عربية واضحة.
3. **حاجز منع نسخ كروت RADIUS إلى MikroTik المحلي** (`backend/src/lib/mikrotik-voucher-guard.ts` + `hotspot-voucher.service.ts`):
   - منع أي كتابة أو مزامنة إلى `/ip/hotspot/user` في MikroTik ما لم يكن الراوتر مضبوطاً صراحةً على `authMode: 'local'` ومفعّلاً.
4. **إصلاح الثغرات الأمنية الحرجة (P0)**:
   - **CORS (`backend/next.config.ts` + `backend/src/lib/cors-policy.ts`)**: إزالة التعارض بين `Access-Control-Allow-Origin: '*'` و`Access-Control-Allow-Credentials: 'true'` واستبداله بنطاق موثوق قابل للضبط عبر `ALLOWED_ORIGINS` أو `NEXTAUTH_URL`.
   - **Fail-Closed في مصادقة الوكلاء (`backend/src/server/auth/agent-jwt.ts`)**: إيقاف السماح بتمرير التوكن عند تعطل قاعدة البيانات وفرض الرفض الآمن مع تسجيل الخطأ دون كشف الأسرار.
   - **منع تزوير IP وحد الذاكرة (`backend/src/proxy.ts` + `backend/src/lib/proxy-ip.ts` + ملفات Nginx)**: استخراج IP العميل من `X-Real-IP` أو من أقصى اليمين في `X-Forwarded-For` بعد استبعاد البروكسيات الموثوقة، وتحديث إعدادات Nginx لاستخدام `$remote_addr`، وتقييد ذاكرة `BoundedRateLimiter`.
5. **حذف خيارات وصفحات الألياف الضوئية بالكامل من الواجهة**:
   - إزالة قوائم OLT/ONU وGenieACS وOTB/JC/ODC/ODP ومخططات التقسيم وتتبع الألياف من لوحة الإدارة (`AdminClientLayout.tsx`) وبوابة الفني (`TechnicianPortalLayout.tsx`).
   - حذف 16 مجلد صفحة خاصة بالألياف الضوئية من الواجهة مع **الحفاظ على جداول قاعدة البيانات دون حذف** لضمان التوافق وعدم كسر الترقيات أو الاستعادة.
   - الإبقاء على إدارة **Starlink** والخريطة الموحدة (المتمركزة على السويري `15.979722, 49.020000`) وصحة الشبكة وإدارة الراوترات وFreeRADIUS.
6. **توحيد الهوية والتوقيت والبيئة**:
   - تعديل التوقيت الافتراضي إلى `Asia/Aden` (`+03:00`) في `backend/src/lib/timezone.ts` و`frontend/src/lib/timezone.ts` و`backend/cron-runner.ts`.
   - تنظيف الأمثلة الإندونيسية المتبقية في `frontend/src/locales/ar.json`.
   - إصلاح `.github/workflows/sync-readme-changelog.yml` للعمل على فرع `main`، وإضافة `p0-hardening-suite.test.mjs` إلى `.github/workflows/check-web.yml`.
   - إزالة مجلد `.devin/` من حزمة المشروع.

### ب. منفّذ برمجياً ويحتاج اختباراً ميدانياً على خادم Debian + MikroTik
- تكامل `backend/src/app/api/radius/authorize/route.ts` و`accounting/route.ts` و`backend/freeradius-config/mods-available/rest` مع خادم FreeRADIUS 3.x فعلي وراوتر MikroTik RouterOS v6/v7 (بما في ذلك استجابة `Mikrotik-Total-Limit-Gigawords` وفصل CoA Disconnect الحي).
- رفع تجمع اتصالات SQL في `backend/freeradius-config/mods-available/sql` (`pool.max = 32`).
- إعدادات Nginx المحدثة (`X-Forwarded-For $remote_addr`).

### ج. غير مكتمل / متعثر في هذه الجلسة (مع توضيح السبب)
- **تشغيل `pnpm build` واختبارات MariaDB / Debian QEMU VM / Flutter APK**: لم تتوفر أدوات `pnpm` و`Node 24` و`MariaDB` و`FreeRADIUS` و`Flutter SDK` داخل بيئة الحزمة المعزولة (Node المتوفر v18.20.4 بدون `node_modules`). يجب تشغيل مسار GitHub Actions (`check-web.yml` و`build-apk.yml`) على الالتزام الجديد بعد رفعه للتحقق الكامل من البناء والـ VM وAPK.
- **إعادة هيكلة الملفات الضخمة (God Files) ونقل بوابات غير الأدمن من `localStorage` إلى `HttpOnly` cookies**: مقترحة كمرحلة لاحقة مستقلة لتجنب تغييرات واسعة غير مختبرة على الواجهة بدون تشغيل Next.js build وPlaywright.

## 2. نتائج الاختبارات الفعلية المنفذة

- `node --test backend/tests/p0-hardening-suite.test.mjs`: **7/7 ناجح (0 فشل)**.
- `node --test mobile/scripts/server-config.test.mjs`: **6/6 ناجح (0 فشل)**.
- بقية ملفات `.mjs` التي تستورد `.ts` مباشرة (`hadramout-update-source.test.mjs`، `check-hadramout-branding.mjs`، `voucher-design-file.test.mjs`، `collector-settlements.test.mjs`) تتطلب Node 24 أو `tsx` (كما في بيئة CI).

## 3. قائمة الملفات المضافة والمعدلة والمحذوفة

### ملفات جديدة
- `backend/src/lib/radius-quota.ts` — محرك الأرصدة 64-bit والمحاسبة المتكررة وتفريق أسباب الانتهاء.
- `backend/src/lib/mikrotik-voucher-guard.ts` — حاجز الفصل الصارم بين وضع `radius` ووضع `local`.
- `backend/src/lib/proxy-ip.ts` — استخراج IP موثوق مقاوم لتزوير XFF ومحدد معدل محدود بالذاكرة.
- `backend/src/lib/cors-policy.ts` — سياسة CORS آمنة بدون تعارض `*` مع `credentials: true`.
- `backend/tests/p0-hardening-suite.test.mjs` — اختبارات P0 شاملة (25 GiB، 160 GiB، كلمة المرور، الحاجز، الأمان، حذف الألياف).
- `docs/HADRAMOUT-AUDIT-AND-CHANGES-AR.md` — هذا التقرير.

### ملفات معدلة
- `backend/src/app/api/radius/authorize/route.ts`
- `backend/src/app/api/radius/accounting/route.ts`
- `backend/src/server/services/mikrotik/hotspot-voucher.service.ts`
- `backend/src/server/auth/agent-jwt.ts`
- `backend/src/proxy.ts`
- `backend/next.config.ts`
- `backend/freeradius-config/mods-available/rest`
- `backend/freeradius-config/mods-available/sql`
- `backend/src/lib/timezone.ts`
- `backend/cron-runner.ts`
- `frontend/src/lib/timezone.ts`
- `frontend/src/locales/ar.json`
- `frontend/src/app/admin/AdminClientLayout.tsx`
- `frontend/src/app/technician/TechnicianPortalLayout.tsx`
- `deploy/nginx-salfanet.conf`
- `deploy/nginx/salfanet.conf`
- `deploy/salfanet-subdomains.conf`
- `.github/workflows/check-web.yml`
- `.github/workflows/sync-readme-changelog.yml`
- `README.md` و `CHANGELOG.md`

### ملفات ومجلدات محذوفة
- 16 مجلد صفحة خاصة بالألياف الضوئية (OLT/ONU/ODC/ODP/Fiber/GenieACS) في `frontend/src/app/admin/` و`frontend/src/app/technician/`.
- مجلد `.devin/` (أدوات وكيل التطوير غير اللازمة للإنتاج).

## 4. استكمال الحزمة الثانية (v5.52.1 — الأمان، التشخيص، الأداء، والتوثيق)
- **تعقيم HTML لمواضع `dangerouslySetInnerHTML`** (`frontend/src/lib/sanitize-html.ts`): تطبيق التعقيم على 6 واجهات عرض ديناميكية (معاينة البريد، قوالب الهوتسبوت، خطوات VPN، بوابة الوكيل، وتسجيل دخول العميل والفني).
- **تطبيع الأرقام العربية/الفارسية لاسم المستخدم فقط** (`backend/src/lib/voucher-login-policy.ts` + `frontend/src/lib/hotspot-login-template.ts`): تحويل `٠-٩` و`۰-۹` في حقل اسم المستخدم مع الحفاظ الحرفي على كلمة المرور (حالة الأحرف والمسافات).
- **فصل تشخيص MikroTik API عن FreeRADIUS** (`backend/src/lib/nas-diagnostics.ts` + `backend/src/app/api/network/routers/[id]/diagnostics/route.ts`): التحقق المستقل من API وRADIUS Auth وRADIUS Accounting ومنع إظهار الجهاز كمتصل بـ RADIUS لمجرد نجاح API.
- **حماية الأداء وقاعدة البيانات**: إضافة ترحيل فهارس MariaDB التراكمي (`backend/prisma/migrations/20261213_hadramout_p0_indexes.sql`) وخدمة تقليم سجلات `radacct` المغلقة على دفعات (`backend/src/server/services/radius/radacct-retention.ts`).
- **موثوقية الخادم والأمان**: منع كتم `uncaughtException` الحرجة في `backend/src/server/db/client.ts` مع عزل خطأ `node-routeros` المعروف فقط، واستبدال استدعاءات `exec` النصية في `vps-l2tp-peer/route.ts` بـ `execFile` و`fs/promises`.
- **توسيع العقود المشتركة وCI والمختبر المعزول**: توسيع `packages/shared-types/src/index.ts`، إضافة `concurrency` وتوسيع اختبارات `check-web.yml`، إضافة `docs/INSTALL-AND-RESTORE-AR.md` وسكريبت الفحص المعزول `frontend/vps-install/safe-update/verify-radius-p0-lab.sh`، واختبارات `backend/tests/p1-hardening-suite.test.mjs`.
