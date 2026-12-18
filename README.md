# حضرموت راديوس 2 — Hadramout Radius2

نظام متكامل لإدارة شبكات الإنترنت والهوتسبوت وPPPoE والمحاسبة وFreeRADIUS وMikroTik وStarlink، مبني على بنية `pnpm` Monorepo (واجهة Next.js + خادم API مستقل + FreeRADIUS + خدمة واتساب + تطبيقات Flutter).

> الإصدار المحلي **24.0.3**، مرشّح اختبار لم يحصل على اعتماد النشر. الواجهة عربية باتجاه RTL، والتوقيت `Asia/Aden`، والعملة ر.ي.
>
> [تقرير 24.0.3 ونتائج الاختبارات](V24.0.3-REPORT-AR.md)
>
> تقارير 24.0.2 السابقة · [الحالة](MASTER-DEVELOPMENT-STATUS.md) · [التطوير](DEVELOPMENT-REPORT.md) · [التحقق](VERIFICATION-REPORT.md) · [المتبقي](REMAINING-ISSUES.md)
>
> تقارير V23 وV24 السابقة تصف إصداراتها الأصلية فقط. يظل المصدر المحلي منفصلًا عن أي فرع بعيد.

احتفظ بإعدادات المستودع القائم وافصل بيئة الاختبار عنه. تعتمد الخدمات مسارات داخلية مشتركة، لذلك استخدم مضيفًا مستقلًا للمختبر.

## أبرز المميزات
- **مركزية RADIUS الكاملة:** إدارة الكروت والمصادقة والأرصدة بدقة 64-bit (`Gigawords`) وحاجز برمجي صارم يمنع نسخ كروت وضع `RADIUS` إلى مستخدمي MikroTik المحليين.
- **محاسبة متكررة (Idempotent) وتأكيد طلبات الفصل عبر CoA:** حماية من تكرار حزم المحاسبة وتأخرها مع دعم الأرصدة الكبيرة (>150 GiB) وتفريق مدة الاستخدام الفعلية عن الصلاحية التقويمية.
- **إدارة أجهزة Starlink (`SL1`/`SL2a`):** تشخيص محلي مشروط عبر `grpcurl` و`device.proto` مع التحقق من معرّف UT ومنع SSRF.
- **نظام تحديث آمن من لوحة التحكم:** نسخ احتياطي لـ MariaDB، تحقق من التوافق، فحص صحة Nginx بصيغة fail-closed، وتراجع تلقائي عند الفشل.
- **أمان محصّن:** مصادقة وكلاء Fail-Closed، حماية ضد تزوير `X-Forwarded-For`، محدد معدل محدود بالذاكرة، وسياسة CORS صريحة.
- **واجهة منظّفة بدون خيارات الألياف الضوئية:** مخصصة لبيئة شبكات الهوتسبوت وMikroTik وStarlink.

## التثبيت والترقية على Debian

1. راجع [قائمة التحقق](REMAINING-ISSUES.md) أولًا. يتطلب التثبيت إعداد قاعدة MariaDB محلية وحسابًا للخدمة وملفات البيئة الخاصة بها.
2. للتثبيت النظيف على خادم اختبار اتبع برنامج التثبيت في `frontend/vps-install/`. تستخدم هذه النسخة `prisma migrate deploy` مع تهيئة التصنيفات المحاسبية.
3. لدراسة ترقية 24.0.0 أو 24.0.1 أو 24.0.2 ذات الهجرات التسع في المختبر فك الحزمة في مسار مستقل عن التثبيت القائم وراجع `deploy/deploy.sh`. يتطلب التحديث سجل هجرات قائمًا ونسخة احتياطية قابلة للاستعادة. عامل التحديث المعتاد عبر Git لا ينفذ تغييرات مخطط قاعدة البيانات.

راجع [تأهيل اللوحة](PANEL-UPDATE-QUALIFICATION.md) و[دليل التثبيت](INSTALLATION_GUIDE.md) و[اختبار الاستعادة](DATA-PRESERVATION-REPORT.md). الحزمة غير موقعة ولا تتضمن اعتمادًا لترقية إنتاجية أو مفاتيح نشر.

## الاختبارات السريعة

يُشغّل `pnpm test` المجموعات المحلية بعد تجهيز الحزم وعميل Prisma. يمكن أيضًا تشغيل فحوص محددة.

```bash
node --test backend/tests/*.test.mjs
node --test mobile/scripts/*.test.mjs
node frontend/scripts/check-hadramout-branding.mjs
```

## سجل تغييرات Radius2

يقتصر الملخص على إصدارات المشروع المستقل. محفوظات المشروع السابق تبقى في [CHANGELOG.md](CHANGELOG.md)، ولا تمثل اعتمادًا للإنتاج.

<!-- AUTO-CHANGELOG:START -->

### [24.0.3] — مرشّح محلي

إزالة أرقام الاتصال ومعرّفات المشتركين التجريبية، وتوحيد تنسيق الموبايل اليمني، وتعريب مسارات التشغيل، وإصلاح استيراد المشتركين والتحقق من التكرار وجلب الإشعارات.

### [24.0.2] — مرشّح محلي

- تحقّق من العميل الشبكي، وحماية تكرار سداد الفواتير، وتوقيع بيانات الإصدار وسجل للتحديث، وبناء التطبيقات وفحصها في المختبر. راجع [تقرير التحقق](VERIFICATION-REPORT.md) لنتائج كل منصة.

### [24.0.1] — 2026-12-18

- تحسين تحقّق التحديثات المحلية واتساق الإجماليات التاريخية ومعالجة نتائج الطلبات المؤجلة.
- إظهار أسعار الكروت غير الموثّقة وتصحيح مفاتيح تقارير تطبيق الإدارة.
- إضافة اختبارات انحدار وقياس حمل حقيقي داخل مختبر ببيانات اصطناعية. انظر [المصفوفة](MASTER-DEVELOPMENT-STATUS.md).

### [24.0.0] — 2026-12-18

- توحيد تفعيل أول استخدام الكرت، وضبط عدادات الجلسات عند تأخر التحديثات، وتسوية الفاتورة مرة واحدة.
- تجميع الإيرادات وفق توقيت عدن وإظهار السجلات التي تفتقر إلى سعر محفوظ. تحسين طباعة QR المحلية وتفعيل فحص الأنواع أثناء البناء.
- راجع [تقرير التطوير](V24-DEVELOPMENT-REPORT.md) و[حدود التحقق](V24-REMAINING-ISSUES.md) قبل تجربة الترقية.

### [Unreleased] — P0 stabilization candidate

- تشديد ملكية الحسابات المركزية والمحلية، وتعطيل المزامنة والحذف غير الموثوقين.
- قراءة الأرصدة والأرشيف بشكل متسق، تعليق حذف سجلات المحاسبة، وتحديد NAS والجلسة لطلب الفصل.
- إغلاق واجهة حالة الكرت غير المصرح بها، QR محلي وقوالب لكل باقة، وإصلاح مراجع الألياف المفقودة.
- إضافة اختبارات الانحدار وتحسين فحص CI. حالة الاختبارات والقيود في STABILIZATION_REPORT_AR.md.

### [1.1.0] - 2026-12-13

### الإصلاحات الحرجة (P0 — مركزية RADIUS والمصادقة والأرصدة والمحاسبة)
- **مركزية RADIUS الكاملة ومنع نسخ الكروت إلى MikroTik**:
  - إنشاء السياسة المركزية الموحدة `evaluateCentralAccountWritePolicy` في `backend/src/lib/mikrotik-voucher-guard.ts` وتطبيقها في `hotspot-voucher.service.ts` و`arp-hotspot.service.ts` و`ppp-secret.service.ts` (منع `/ip/hotspot/user` و`/ppp/secret` وUser Manager لأي حساب RADIUS أو غير محدد الملكية).
  - إزالة جميع استدعاءات `syncVoucherToAssignedRouter` من مسارات إنشاء الكروت الخمسة: لوحة الإدارة (`hotspot.service.ts`)، الوكلاء (`agent/generate-voucher/route.ts`)، استيراد CSV (`hotspot/voucher/bulk/route.ts`)، الدفع الإلكتروني (`order-settlement.service.ts`)، وإعادة المزامنة (`hotspot/voucher/resync/route.ts`).
  - فصل تشخيص اتصالات MikroTik API وRADIUS Auth وAccounting وCoA عبر `backend/src/app/api/radius/connection-status/route.ts` وواجهة `RadiusConnectionStatusPanel.tsx`.
- **المصادقة Fail-Closed وأنماط الدخول الثلاثة**:
  - تعديل `backend/src/app/api/radius/authorize/route.ts` و`backend/freeradius-config/sites-available/default` (`fail = reject`) لمنع إرجاع `HTTP 204` عند الأخطاء أو فقدان اسم المستخدم.
  - إصلاح `voucher-creation-mode.ts` و`voucher-login-policy.ts` ومخططات Zod (`features/hotspot/schemas.ts` و`features/agents/schemas.ts`) و`hotspot.service.ts` و`hotspot-sync.service.ts` و`bulk/route.ts` لحفظ ودعم الأنماط الثلاثة فعليًا (`username_only`، `same`، `different`) دون تحويل `username-only` إلى `same` ودون فرض كلمة مرور غير معلنة.
  - إضافة قالب صفحة دخول MikroTik RouterOS v6/v7 (`deploy/mikrotik-hotspot-login/login.html`).
- **الأرصدة 64-bit والأرشفة قبل حذف `radacct` وCoA**:
  - تعزيز `backend/src/lib/radius-quota.ts` لحسابات `BigInt` الدقيقة حتى `1 TB+`، وحراسة منع تحوّل الكرت المحدود إلى غير محدود عند تلف الحصة، ودعم السرعات المفتوحة.
  - إضافة جدول `radacct_usage_archive` مع ترحيل إضافي غير مدمر (`20261213_p0_central_radius_and_templates/migration.sql`) وتحديث `radacct-retention.ts` للترحيل الذري قبل الحذف وربطه بـ `authorize` و`accounting`.
  - تحصين `coa.service.ts` باستخدام `execFile` بدل استدعاء الصدفة مع إعادة محاولة مضبوطة.
- **الأمان وتسجيل الخروج**:
  - تصحيح ترتيب معاملات `extractPortalToken('customer', request.headers)` في `backend/src/app/api/customer/auth/logout/route.ts` وتوحيد `rate-limit.ts` على `extractTrustedClientIp`.

### التطويرات والتعريب وإزالة الألياف (P1–P2)
- **مصمم الكروت وربط القوالب بالباقات**: إضافة `visualConfig` و`backgroundImage` و`hotspotProfile.voucherTemplateId` وربطها بالطباعة الجماعية `print-html/route.ts` والمحرر المرئي `VoucherVisualEditor.tsx`.
- **التحديث اليدوي الآمن**: التحقق من منظومة `ServerUpdatePanel.tsx` و`changelog/route.ts` و`updater.sh` وتحديث `update-source.ts` لقبول حزم `hadramout-*.apk` و`salfanet-*.apk`.
- **إزالة الألياف الضوئية بالكامل**: حذف 18 مسار API و4 صفحات إدارية و5 مجلدات مكونات ومهام جدولة (`olt_poll`, `acs_alert`, `cron/acs-alert`) وقوائم ONT من تطبيقات Flutter دون حذف الجداول التاريخية.
- **تطبيق المشترك والهوية والتعريب**: إضافة `api/customer/voucher-status/route.ts` و`voucher_status_service.dart`، وتوحيد الإصدار `1.1.0`، وإحداثيات السويري بحضرموت (`15.979722, 49.020000`)، و`arabic-digits.ts`.

### الاختبارات المنفذة
- تنفيذ 29 اختبارًا آليًا عبر `node --test` (بما فيها حزمة الاختبارات السلوكية الجديدة `p0-behavioral-radius-and-vouchers.test.mjs`): **29/29 ناجحة**، مع توثيق الاختبارات الميدانية غير المنفذة في `TEST_RESULTS.md`.

<!-- AUTO-CHANGELOG:END -->
