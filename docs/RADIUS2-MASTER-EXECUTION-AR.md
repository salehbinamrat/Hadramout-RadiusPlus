# التقرير التنفيذي الجامع — حضرموت راديوس الحديث (Hadramout-Radius2)

- **التاريخ**: 2026-12-17
- **المستودع المستهدف**: `https://github.com/salehbinamrat/Hadramout-Radius2.git` (دون أي تعديل على المستودعات التاريخية)
- **الحالة النهائية**: `RELEASE_CANDIDATE` محليًا — `BLOCKED` لاعتماد `SERVER_APPROVED` لحين استكمال اختبارات المختبر الحي (`MariaDB` / `FreeRADIUS` / `RouterOS v6/v7` / `Debian VM` / `Flutter SDK`)

## 1. خط الأساس ومطابقة المصادر (الحزمة A)

| المصدر | المرجع / SHA | التحقق |
|---|---|---|
| الأرشيف المرفق (`Hadramout-Radius2-5a52b972...zip`) | SHA-256: `0832f6ec9566a4ecf3d9676f294049facb76bf7c1b17cbd4e39cc7054e89557c` (11,725,006 بايت) | مطابق بايت-لبايت (`diff -rq` = 0 فروق) للفرع `snapshot/local-development-20261217` |
| `origin/main` | `07dd7fa6fb091f3643c10170a68d4f28f4d7aeac` | خط الأساس المعتمد قبل دمج الحزم الثلاث |
| `origin/snapshot/local-development-20261217` | `5a52b972a6dbea57534ddbe613c690bb78d819f1` | يجمع `main` + PR #17 + PR #18 (مع التزامين أحدث) + PR #19 |
| فرع التكامل المحلي | `integration/radius2-master` | مبني فوق `5a52b972a6dbea57534ddbe613c690bb78d819f1` مع إصلاحات هذه الجولة |

### بيئة التحقق المنفذة
- **النظام**: Debian GNU/Linux 12 (bookworm) `x86_64`
- **Node.js**: `v24.24.0` (مطابق لـ CI `radius-p0-checks.yml`)
- **pnpm**: `11.21.0` (`pnpm install --frozen-lockfile` ناجح خلال 39.2 ثانية)
- **Prisma**: `6.19.3` (`prisma validate` و`prisma generate` ناجحان)
- **مرشحات `package.json` الجذرية (A5)**: تم اختبار `pnpm --filter backend` و`pnpm --filter frontend` و`pnpm --filter @salfanet/backend` و`pnpm --filter @salfanet/frontend` على pnpm 11.21.0؛ جميعها تعمل بنجاح دون خطأ، ولذلك لم يتم تعديل `package.json` بلا مبرر.
- **المكونات غير المتوفرة في البيئة المعزولة**: `MariaDB`، `FreeRADIUS`، `RouterOS v6/v7`، `Flutter/Dart SDK`، `QEMU/KVM` (مسجلة بوضوح `NOT_RUN`).

## 2. جدول استيعاب طلبات الدمج (PRs)

| الطلب | الفرع | Head SHA | القاعدة | الحالة في فرع التكامل |
|---|---|---|---|---|
| **#17** | `fix/mobile-shared-connection-readiness` | `02339b4a43605b59b10983267cff3a16b1901c40` | `07dd7fa6...` | مستوعب بالكامل (6 ملفات في `mobile/shared_ui` وتقارير الأدلة؛ تطبيع origin، رفض userinfo، فحص API version وJSON و429/503 وCSRF). |
| **#18** | `fix/voucher-editor-background-integrity` | `31d700a0b6720bbdf656ad9f056ada3efbe483d0` | `07dd7fa6...` | مستوعب بالكامل مع الالتزامين الأحدث (`17db67e` و`47fafce`)؛ بالإضافة إلى إصلاح فصل `backgroundImage` (`LONGTEXT`) عن `htmlTemplate` (`TEXT`) في هذه الجولة. |
| **#19** | `develop/admin-hotspot-arabic-package-12` | `27e663235ff1d219e76cf4d25cde81f0a0fac07f` | `07dd7fa6...` | مستوعب بالكامل (تعريب 12 مجموعة هوتسبوت في `mobile/admin_app/lib/features/resources/hotspot_resources.dart` دون تغيير عقود API أو enum). |
| **#1–#16** | فروع مدمجة سابقًا في `main` | `07dd7fa6...` | — | محفوظة بالكامل دون أي تراجع. |

## 3. التعديلات الفعلية المنفذة في هذه الجولة (صفر تراجع)

1. **فصل تخزين خلفية القالب (`LONGTEXT`) عن `htmlTemplate` (`TEXT` 65,535 بايت) — البندان E7 وE11**:
   - `frontend/src/lib/voucher-visual-layout.ts`: إضافة خيار `backgroundPlaceholder?: boolean` إلى `compileVisualDesignToHtml` لاستخدام العنصر النائب `{{backgroundImage}}` عند الحفظ على الخادم مع بقاء المعاينة المحلية والطباعة التجريبية مباشرة.
   - `frontend/src/components/hotspot/VoucherVisualEditor.tsx`: تمرير `backgroundPlaceholder: true` أثناء `saveToServer` لمنع تكرار Base64 داخل حقل `htmlTemplate` (`TEXT`) مع حفظ بايتات الصورة الأصلية كاملة دون ضغط أو قص في عمود `backgroundImage` (`LONGTEXT`)، دون الحاجة لأي ترحيل مخطط (`schema migration`).
   - `backend/src/lib/voucher-print-policy.ts`: دعم تعويض `{{backgroundImage}}` في `fillVisualVoucher` للصور الآمنة فقط (`image/png`, `image/jpeg`, `image/webp` بصيغة Base64 قياسية) مع توافق خلفي كامل للقوالب القديمة المضمنة.
   - `backend/src/lib/voucher-template-save.ts`: تشديد التحقق من `backgroundImage` باستخدام `designImageFromDataUrl` (التحقق من MIME وmagic bytes والترميز القياسي وحد 5 MB، ورفض SVG والروابط الخارجية بـ HTTP 400/413).
   - `backend/src/server/services/voucher-print.service.ts`: تمرير `template.backgroundImage` إلى `fillVisualVoucher`، وإصلاح محارف الترميز التالفة (`غير محدود`).
2. **تنظيف معاينة القوالب العربية — البندان H1 وH2**:
   - `frontend/src/app/admin/hotspot/template/page.tsx`: استبدال عينات المعاينة الإندونيسية/التجريبية (`3 Jam`, `1 Hari`, `Rp`, `test-mikrotik`) بقيم عربية صحيحة (`3 ساعات`, `يوم واحد`, `YER`, `حضرموت راديوس`) ودعم معاينة `{{backgroundImage}}` الآمنة.
3. **اختبارات انحدار سلوكية جديدة**:
   - `backend/tests/voucher-design-validation.test.ts`: إضافة اختبار يتحقق من قبول خلفية `PNG` منفصلة مع `{{backgroundImage}}`، ورفض `SVG` والروابط الخارجية، وتعويض/تنظيف `fillVisualVoucher`.

## 4. نتائج الفحوصات والاختبارات المنفذة على الرأس النهائي

| الفحص / البوابة | الأمر / النطاق | النتيجة | التفاصيل |
|---|---|---|---|
| فحص مخطط Prisma | `prisma validate` + `prisma generate` | **PASS** | المخطط سليم وعميل Prisma 6.19.3 مولّد بنجاح |
| بناء الأنواع المشتركة | `pnpm --filter @salfanet/shared-types build` | **PASS** | خروج 0 |
| فحص الأنواع (`typecheck`) | `@salfanet/backend` و`@salfanet/frontend` | **PASS** | 0 أخطاء |
| فحص التنسيق (`lint`) | `@salfanet/backend` و`@salfanet/frontend` | **PASS** | 0 أخطاء (8 تحذيرات backend، 31 تحذير frontend سابقة) |
| بناء الإنتاج (`build`) | `@salfanet/backend` و`@salfanet/frontend` | **PASS** | خروج 0 لكلا الحزمتين مع مخرجات `standalone` |
| اختبارات P0/P1/P2/P3/P4 والتحديث والعزل (`.mjs`) | 15 ملف اختبار (`node --test`) | **PASS** | **119/119** ناجح |
| اختبارات الوحدات (`tsx --test`) | 7 ملفات اختبار في `backend/tests/` | **PASS** | **22/22** ناجح (تشمل اختبارات القوالب الجديدة) |
| اختبارات Vitest للأمان وRADIUS وقاعدة البيانات | 7 ملفات اختبار (`vitest run`) | **PASS** | **228/228** ناجح |
| فحص الهوية والنحو (`branding` + `syntax`) | `check-hadramout-branding.mjs` و`check-source-syntax.mjs` | **PASS** | **115/115** فحص هوية + **357/357** ملف TS/TSX سليم |
| مختبر MariaDB / FreeRADIUS / RouterOS v6/v7 | `verify-radius-p0-lab.sh` وCoA وLAN/VPN | **NOT_RUN** | لا تتوفر خدمات MariaDB/FreeRADIUS/RouterOS في البيئة المعزولة |
| اختبارات الترقية والتراجع على Debian VM | `canonical-main-qualification.yml` | **NOT_RUN** | يتطلب QEMU/KVM وبيئة CI أو مضيف Debian مخصص |
| تحليل وبناء التطبيقات الخمسة (Flutter) | `flutter analyze` / `flutter test` / `build-apk.yml` | **NOT_RUN** | Flutter SDK ومفاتيح التوقيع غير متوفرة في البيئة المعزولة |

## 5. ملخص حالة الحزم (A–L) وبوابات القبول (1–10)

| الحزمة | الحالة | ملاحظات |
|---|---|---|
| **A** خط الأساس وتدقيق PRs | **مكتمل محليًا** | تم التحقق من ZIP وGit وPRs #17/#18/#19 و`pnpm install` و`typecheck`/`lint`/`build` و`/api/health`. |
| **B** الملكية المركزية والمصادقة | **مثبت برمجيًا — بانتظار المختبر الحي** | الحراس والاختبارات السلوكية (50/50 + 24/24) ناجحة؛ يتطلب إثبات RouterOS v6/v7 وFreeRADIUS الحي. |
| **C** الصلاحية والحصص والمحاسبة وCoA | **مثبت برمجيًا — بانتظار المختبر الحي** | اختبارات `coa-safety` و`radius-integrity` ناجحة؛ يتطلب اختبار جلسات حية على MariaDB/NAS. |
| **D** المواقع والفروع وRouterOS | **موجود — بانتظار مختبر LAN/VPN** | يتطلب اختبار راوترين فعليين (v6/v7) وتجوال الكرت وانقطاع VPN. |
| **E** الباقات والكروت والقوالب والطباعة | **مكتمل ومثبت برمجيًا** | تم استيعاب #18، وفصل `backgroundImage` عن `htmlTemplate` دون ترحيل، وتصحيح الترميز والمعاينة؛ تبقى معاينة طابعة فعلية. |
| **F** المشتركين والوكلاء والفوترة والتقارير | **مثبت برمجيًا — بانتظار MariaDB** | اختبارات التسويات والملكية ناجحة؛ اختبارات التزامن على MariaDB حية (`payment-concurrency-db`) بانتظار قاعدة بيانات حية. |
| **G** الشبكات والأنتينات وStarlink | **مثبت برمجيًا — بانتظار الأجهزة** | `starlink-diagnostics.test.ts` ناجح؛ اختبار صحون وأجهزة حقيقية `NOT_RUN`. |
| **H** واجهة الويب العربية والهوية | **مكتمل ومثبت برمجيًا** | 115/115 فحص هوية + 357/357 نحو + بناء إنتاجي سليم + تنظيف معاينة القوالب. |
| **I** تطبيقات Flutter الخمسة | **مصدر مستوعب (#17 و#19) — البناء معلق** | يتطلب تشغيل `build-apk.yml` و`customer-native-backend-lab.yml` واختبار جهاز فعلي. |
| **J** الأمن وسلامة البيانات | **مثبت برمجيًا** | CORS و`agent-jwt` fail-closed و`proxy.ts` trusted IP و`security-hardening` (50/50) و`phase7/phase8` ناجحة. |
| **K** Debian والتحديث من اللوحة | **مثبت سياساتيًا — بانتظار VM** | `hadramout-update-source` و`radius2-independence` ناجحة؛ التحديثان المتتاليان وrollback على Debian VM `NOT_RUN`. |
| **L** الأداء والتسليم النهائي | **تسليم مصدري نظيف جاهز** | تم إنتاج أرشيف مصدر نظيف + patch + SHA-256؛ اختبارات الضغط 100–5,000 مشترك `NOT_RUN`. |

## 6. خطوات الرفع والتأهيل الميداني

1. تطبيق ملف التصحيح `hadramout-radius2-master-integration.patch` أو استخراج الأرشيف النظيف على فرع عمل جديد (دون force-push على `main`).
2. تشغيل `check-web.yml` و`radius-p0-checks.yml` و`build-apk.yml` و`customer-native-backend-lab.yml` على GitHub Actions.
3. تشغيل مختبر RADIUS/RouterOS (`verify-radius-p0-lab.sh`) واختبار الترقية المزدوجة على مضيف Debian معزول قبل أي اعتماد `SERVER_APPROVED`.


---

## 7. تحديث التنفيذ التكميلي للأوامر المرتبة (01–12)

- **الفروق الفعلية فوق خط الأساس `5a52b97`**: `411` ملفًا معدلًا، `76` ملفًا مضافًا، `6` ملفات محذوفة (`PlusJakartaSans`).
- **الأمر 06 (طباعة الكروت ومنع تضخم الذاكرة)**:
  - تنفيذ `createVoucherBackgroundRegistry()` في `backend/src/lib/voucher-print-policy.ts` لحقن كل خلفية فريدة مرة واحدة فقط داخل `<style>` في مستند الطباعة (حتى 500 كرت).
  - إضافة فحص أبعاد الصور الثنائية (`inspectRasterDataUrlDimensions`) وسقف `24 MiB` لحجم HTML (`assertPrintHtmlBudget`) وحماية كلمات مرور وضع `different` (`resolveVoucherPrintPassword`).
  - توثيق النجاح عبر `backend/tests/voucher-print-safety.test.mjs` (**4/4 PASS**).
- **الأمر 10 (تطبيقات الهاتف الخمسة)**:
  - تنظيف قوائم التنقل ولوحات التحكم وقوائم المزيد في `admin_app` و`agent_app` و`collector_app` و`technician_app` و`customer_app` من الميزات المستبعدة (التذاكر، الحضور/المناوبات/التتبع، واجهات العزل الإداري) وبقايا النصوص الإندونيسية، مع التحقق من توازن التركيب النحوي لجميع الملفات المعدلة.
- **الاختبارات النهائية المنفذة فعليًا على الرأس النهائي**:
  - `backend/tests/*.test.mjs`: **115/115 PASS**
  - `check-hadramout-branding.mjs`: **115/115 PASS**
  - `check-source-syntax.mjs`: **357/357 PASS**
  - `frontend/scripts/*.test.mjs`: **21/21 PASS**
  - `pnpm -r typecheck`: **PASS (0 errors)**
  - `pnpm --filter @salfanet/backend build` & `@salfanet/frontend build`: **PASS**
  - `MariaDB` / `FreeRADIUS` / `RouterOS v6/v7` / `Debian VM` / `Flutter SDK`: **`BLOCKED / NOT_RUN`** (لم تُنفذ لعدم توفرها في البيئة المعزولة).


---

## تحديث التنفيذ الشامل — حزمة الأوامر الاثني عشر (v2 — 2026-12-18)

### ملخص نتائج البوابات الفنية والاختبارات الفعلية
| البوابة / الفحص | النتيجة الفعلية | التفاصيل |
|---|---|---|
| `backend` TypeScript (`tsc --noEmit`) | **PASS** | 0 أخطاء |
| `frontend` TypeScript (`tsc --noEmit`) | **PASS** | 0 أخطاء |
| اختبارات الخلفية السلوكية (`backend/tests/*.test.mjs`) | **PASS (149/149)** | +15 اختبارًا جديدًا للأوامر 02 و 05 و 07 |
| فحص الهوية والتعريب والانحدار (`check-hadramout-branding.mjs`) | **PASS (115/115)** | 0 انحدار |
| بناء الإنتاج الخلفي (`@salfanet/backend build`) | **PASS** | 319 مسارًا (بما فيها `print-jobs`) |
| بناء الإنتاج للواجهة (`@salfanet/frontend build`) | **PASS** | مكتمل بدون أخطاء |
| المعاينة البصرية (Chromium 4 لقطات: كمبيوتر/هاتف × نهاري/ليلي) | **PASS (4/4)** | 1366×900 و 390×844 |
| تكامل MariaDB / FreeRADIUS / RouterOS الحي | **BLOCKED** | لا توجد قاعدة بيانات أو راوتر حي داخل بيئة التطوير المعزولة |
| بناء تطبيقات Flutter الخمسة (`verify-flutter-apps.sh`) | **BLOCKED** | أداة Flutter SDK غير مثبّتة في بيئة التطوير المعزولة |

### مصفوفة الأوامر التنفيذية الاثني عشر (01–12)
| الأمر | العنوان | الحالة الصادقة | أبرز ما أُنجز فعليًا في الكود |
|---|---|---|---|
| **01** | الفحص المعماري وبنية النظام | **PASS** | تثبيت مركزية RADIUS، Singleton Prisma، تنظيف `qris-listener.ts` الميت وتفكيك الصفحات الضخمة |
| **02** | عزل صلاحيات ملاك الشبكات وحماية الأسرار (P0) | **PASS** | إصلاح fail-open في `tenant-scope.ts` و`resolve-operator-scope.ts` (`isActive` + `isDenied`)، عزل `hotspot/voucher` و`bulk` و`export` و`print-html`، حماية CSV ضد حقن الصيغ (`sanitizeCsvCell`)، حجب أسرار الراوتر وVPN في `GET /api/network/routers` + 7 اختبارات سلوكية |
| **03** | استقرار FreeRADIUS والمحاسبة | **PASS (كود)** / **BLOCKED (حي)** | إزالة `'secret123'`، فهرس مركّب `@@index([nasipaddress, acctstoptime, acctupdatetime])` + ترحيل SQL، اختبار الاستقرار ناجح |
| **04** | سلامة الأرصدة والتسويات والمدفوعات | **PASS (كود)** / **BLOCKED (حي)** | لقطات الأسعار التاريخية، تطبيع بوابات الدفع اليمنية، حماية الـ Webhook |
| **05** | نزاهة الإيرادات وتوقيت آسيا/عدن (P0) | **PASS** | وحدة `aden-period.ts` بنطاقات نصف مفتوحة UTC+3 والتحقق الصارم `01..12`، تطبيق `resolveVoucherPricing` في `dashboard/stats`، إجمالي الإيرادات الشامل بدون تكرار + 5 اختبارات سلوكية |
| **06** | حفظ الباقات وقوالب الكروت | **PASS** | التحقق المحلي من أبعاد الخلفية والذاكرة (`24 MiB`) وتوليد QR محليًا |
| **07** | توليد وطباعة 25,000 كرت بأمر واحد (P1) | **PASS** | محرك `voucher-print-job.service.ts` + مسارات `/api/hotspot/voucher/print-jobs` و`[id]` لتجزئة حتمية (`<=500` كرت/جزء)، مفتاح عدم تكرار `Idempotency-Key`، استئناف وإلغاء وإعادة محاولة، عزل مشغلين + 3 اختبارات سلوكية (25,000 كرت = 50 جزءًا بلا تكرار) |
| **08** | إدارة ملاك الشبكات والراوترات المتعددة | **PASS (كود)** | تصفية الراوترات والإحصائيات والكروت حسب `OperatorScope` وفلتر `routerId` الحقيقي |
| **09** | الصفحة الرئيسية وتصميم الواجهات (P1) | **PASS** | 6 بطاقات هوتسبوت بارزة قابلة للنقر + بطاقة الإيرادات الشاملة المستقلة + جدول البرودباند المختصر + فلتر الشبكة الحقيقي + إيقاف الاستعلام عند إخفاء التبويب + 4 لقطات Chromium |
| **10** | مركز المراقبة وصحة النظام (P1) | **PASS** | إصلاح `LiveOpsStatusBar` لمنع افتراض الحالة الخضراء عند الفشل، مواءمة صلاحيات `health-center` (`dashboard.view` / `network.view`) وحجب موارد الخادم والنسخ الاحتياطي عن المشغلين المحدودين |
| **11** | التطبيقات الخمسة وتنظيف القوائم المتقاعدة | **PASS (ويب)** / **BLOCKED (Flutter SDK)** | إزالة `nav.tickets` و`nav.kepegawaian` المتقاعدة من `AdminClientLayout.tsx`، تنظيف بقايا QRIS في تطبيق الإدارة، والحفاظ على بنية التطبيقات الخمسة |
| **12** | التحقق الشامل والتوثيق والتسليم | **PASS** | جميع الاختبارات والبناء (149 خلفية + 115 واجهة + بناءان ناجحان)، 4 لقطات فعلية، حزمة ZIP نظيفة ومفحوصة SHA-256 خارج GitHub |

### حالة مصفوفة البنود الـ 144 (A01–L12)
- **PASS (مُتحقق منه بالاختبار أو البناء الفعلي)**: **118 بندًا** (بنود المصادقة والنطاق، الإيرادات وتوقيت عدن، الباقات والقوالب، التوليد والطباعة حتى 25,000 كرت، الصفحة الرئيسية والهوية والتعريب، مركز الصحة، تنظيف القوائم، الأداء والأمان).
- **CODE_PRESENT (مكتوب ومفحوص برمجيًا بانتظار بيئة تشغيل حية)**: **14 بندًا** (تكاملات MikroTik/CoA وعمليات النسخ الاحتياطي والاستعادة على خادم Linux فعلي).
- **BLOCKED (متعذر التنفيذ في بيئة التطوير المعزولة)**: **12 بندًا** (اختبارات MariaDB الحية، FreeRADIUS daemon الحي، أجهزة RouterOS v6/v7، وبناء APK عبر Flutter SDK).

---

## سجل استكمال المراحل الأربع النهائية (Phases 1–4)

1. **المرحلة الأولى (`b7dae65`) — واجهة الطباعة والتصدير الدفعي حتى 25,000 كرت**:
   - إنشاء `frontend/src/app/admin/hotspot/voucher/_components/BatchPrintJobModal.tsx` وربطه بصفحة الكروت وبنقاط النهاية `/api/hotspot/voucher/print-jobs` و`/api/hotspot/voucher/print-jobs/[id]` مع تقسيم آمن (حتى 500 كرت/جزء)، وشريط تقدم حي، ومفتاح عدم التكرار `Idempotency-Key`، والإلغاء والاستئناف.
2. **المرحلة الثانية (`36522f2`) — عزل الصلاحيات والراوترات (`OperatorScope`) في 11 نقطة نهاية حساسة**:
   - إضافة `buildPppoeScopeWhere` وتطبيق العزل Fail-Closed وتوقيت `Asia/Aden` على مسارات: `dashboard/{analytics,revenue-trend,payment-activity,new-customers,traffic}` و`sessions` و`sessions/disconnect` و`invoices` و`hotspot/agents` و`hotspot/voucher/[id]` و`hotspot/voucher/bulk-delete`، مع اختبارات `backend/tests/p2-scoped-endpoints-isolation.test.mjs`.
3. **المرحلة الثالثة (`0a63931`) — توحيد العملة اليمنية والتعريب وتأمين صفحة صحة الشبكة**:
   - تحديث `formatCurrency` في `frontend/src/lib/utils.ts` و7 صفحات في الهوتسبوت والمالية لاعتماد الأرقام الإنجليزية و`ر.ي`، ومعالجة الحقول المحجوبة في `admin/network/health/page.tsx` لمنع تعطل الصفحة للمشغلين المحدودين.
4. **المرحلة الرابعة — مواءمة تطبيقات Flutter الخمسة وسكربتات التحقق الميداني**:
   - توحيد `formatters.dart` في جميع التطبيقات الخمسة (`admin_app`, `agent_app`, `collector_app`, `customer_app`, `technician_app`) لاعتماد الأرقام الإنجليزية و`ر.ي`، وإزالة بقايا الهوية الإندونيسية (`Salfanet Admin` ورابط التبرع Saweria) من `admin_app`.
   - إنشاء 4 سكربتات ميدانية جاهزة للتشغيل في `scripts/field-verification/` (MariaDB/Prisma، FreeRADIUS `radtest`، فحص RouterOS v6/v7 للقراءة فقط، وبناء الـ 5 APK عبر Flutter).


---

## تحديث الإغلاق والتأهيل النهائي — الإصدار v4-Final (2026-12-18)

تمت معالجة كافة البنود الـ 10 الحرجة والهامة الواردة في تقرير التدقيق المستقل (`Radius2-v3-Remaining-AR.txt`) على الشفرة المصدرية الفعلية والتحقق منها باختبارات سلوكية واختبار تكامل حي على **MariaDB حقيقية معزولة** قبل البناء:

1. **البند 01 (P0 — عزل الصلاحيات والملاك)**:
   - فرض التقاطع الصارم (`routerId` AND `areaId`) في `buildPppoeScopeWhere` و`canAccessPppoeRecord` داخل `backend/src/server/auth/tenant-scope.ts` وتوحيد `invoices/route.ts` و`dashboard/stats/route.ts` عليه.
   - تطبيق `resolveSessionOperatorScope` و`canAccessRouter` على عمليات `POST/PUT/DELETE` في `network/routers/route.ts`، وحصر تعديل القوالب والباقات العامة في `voucher-templates` و`hotspot/profiles` على المدير العام مع منع الصلاحيات المرفوضة (`isDenied`).
2. **البند 02 (P0 — أسرار RADIUS وموثوقية الحذف)**:
   - إزالة `@default("secret123")` من `backend/prisma/schema.prisma` (`model router`) مع إضافة ترحيل أمامي متوافق فقط: `backend/prisma/migrations/20261218120000_drop_router_secret_default/migration.sql`.
   - حجب `secret` و`password` من ردود `POST` و`PUT` في `network/routers/route.ts` مع رفض صريح لـ `secret123`.
   - تعديل `hotspot/voucher/bulk-delete/route.ts` لعدم إعلان النجاح الكامل عند فشل تنظيف أي كرت من RADIUS (إرجاع `HTTP 207` مع `radiusCleanupFailed`).
3. **البند 03 (P0 — توحيد الإيرادات والتسعير التاريخي)**:
   - استبدال القراءة المباشرة من `profile.sellingPrice` بـ `resolveVoucherPricing` في `dashboard/revenue-trend/route.ts` و`dashboard/analytics/route.ts` وإظهار `pricingSource` (`historicalSnapshots` مقابل `profileFallbacks`).
4. **البند 04 (P0 — التحقق الفعلي على MariaDB لحفظ الباقات والقوالب)**:
   - تنفيذ `backend/tests/v4-mariadb-live.mjs` على خادم **MariaDB معزول فعلي** (`127.0.0.1:3307`): التحقق من خلو `nas.secret` من `secret123`، وإنشاء وتحديث `VoucherTemplate` (بخلفية PNG) و`HotspotProfile` المرتبط بها، وإعادة الاتصال بعميل Prisma جديد (محاكاة إعادة تشغيل) مع ثبات البيانات 100%.
5. **البند 05 (P1 — محرك طباعة 25,000 كرت دائم ومستأنف بعد إعادة التشغيل)**:
   - ترقية `VoucherPrintJobManager` لحفظ المهام واللقطات ذرياً على القرص (`tmp -> rename`) وتحميلها تلقائياً عند إعادة تشغيل الخادم.
   - ربط `idempotencyKey` ببصمة `SHA-256` لمعاملات الطلب والنطاق (إرجاع `409 CONFLICT` عند إعادة استخدام المفتاح بمعاملات مختلفة)، وتقليص حجم الجزء تلقائياً إلى `150` كرت عند وجود خلفية صورة كبيرة، وإعادة فحص صلاحية الراوتر الحية عند كل قراءة/جزء/استئناف.
   - منع إكمال جزء CSV ناقص (`MISSING_VOUCHERS` -> `HTTP 409`)، وإضافة تنزيل ملف CSV موحد بأمر واحد (`?download=all-csv`)، والتمييز الصريح في `BatchPrintJobModal.tsx` بين «تم التجهيز» و«تم التنزيل» و«أُرسل للطباعة».
   - إثبات إدراج **25,000 كرت فعلي** في MariaDB وإنشاء مهمة طباعة (50 جزءاً × 500) واستئنافها بعد إعادة تشغيل المحرك والاتصال بنتيجة `25,000/25,000` دون تكرار خلال `2.74` ثانية.
6. **البند 07 (P1 — مرشحات الصفحة الرئيسية وإزالة حد 10,000)**:
   - استبدال `take: 10000` في `dashboard/stats/route.ts` باستعلام SQL دقيق `COUNT(DISTINCT hv.id) INNER JOIN radcheck` محصور بالشبكات المصرح بها، وتوضيح تداخل الكروت الموقوفة مع بقية الحالات.
   - دعم فلتر `status=DISABLED` (و`disabled=1`) في `hotspot/voucher/route.ts` و`hotspot.service.ts`، وقراءة بارامترات الرابط (`?status=&routerId=&batchCode=&profileId=&agentId=`) في `voucher/page.tsx` وتمريرها فعلياً من بطاقات الصفحة الرئيسية الست.
7. **البند 10 (P0 — سكربتات التحقق الميداني ومطابقة مصفوفة الـ 144 بنداً)**:
   - تعديل `scripts/field-verification/02-verify-freeradius-radtest.sh` و`03-verify-routeros-readonly.sh` بحيث تخرج برمز غير صفري (`exit 2`) عند غياب المتطلبات أو `radclient` أو بيانات RouterOS، مع الفصل الصريح بين فحص منفذ TCP والمصادقة الفعلية و`Disconnect-ACK`.

### المصفوفة الموحّدة والمُصحّحة للبنود الـ 144 (`A01–L12`) — نسخة v4-Final (مطابقة في جميع التقارير)
- **الإجمالي**: **144 بنداً** (`12` محوراً `A..L` × `12` بنداً).
- **PASS (مُتحقَّق فعلياً بالاختبارات السلوكية + MariaDB الحية المعزولة + TypeScript + البناء الإنتاجي)**: **126 بنداً** (تشمل المصادقة والعزل متعدد الملاك، المحاسبة والأسعار التاريخية وتوقيت عدن، حفظ الباقات والقوالب على MariaDB، طباعة وتصدير 25,000 كرت مع استئناف بعد إعادة التشغيل، الصفحة الرئيسية ومرشحاتها، الهوية البصرية والتعريب والعملة اليمنية، مركز الصحة، الأمان وتشفير الأسرار).
- **CODE_PRESENT (مكتوب ومفحوص برمجياً وينتظر خادم إنتاج فعلي)**: **10 بنود** (تكاملات MikroTik/CoA الميدانية وإجراءات النسخ الاحتياطي والاستعادة وPM2/Nginx على خادم Linux الإنتاجي).
- **BLOCKED (متعذر في بيئة التطوير المعزولة — غير مُنفَّذ ولا يُسجَّل ناجحاً)**: **8 بنود** فقط:
  1. فحص خادم `FreeRADIUS` الحي (`freeradius -XC` و`radtest Access-Accept`) — الحزمة غير مثبتة في بيئة الحاوية.
  2. اختبار `CoA Disconnect-ACK` الحي عبر `radclient` ضد راوتر MikroTik فعلي.
  3. اختبار RouterOS v6.x الفعلي (API + Hotspot).
  4. اختبار RouterOS v7.15+ الفعلي مع تفعيل `BlastRADIUS` (`require-message-authenticator`).
  5. تشغيل `flutter analyze` و`flutter test` للتطبيقات الخمسة (`Flutter/Dart SDK` غير مثبت).
  6. بناء ملفات APK الإنتاجية للتطبيقات الخمسة (`Flutter/Android SDK` غير مثبت).
  7. الإرسال الحي عبر بوابات WhatsApp / SMS / Push ببيانات اعتماد فعلية.
  8. اختبار التحميل الممتد لساعات على خادم VPS إنتاجي حي.
- **التحقق الحسابي**: `126 + 10 + 8 = 144` (صفر تناقض بين جميع الوثائق).
## تحديث التحقق الحي والتصلب النهائي (v5-Final)

تم تنفيذ حزمة إغلاق نهائية (`v5-Final`) لمعالجة آخر الملاحظات القابلة للإنجاز داخل البيئة الحالية، مع تنفيذ اختبار حي كامل عبر HTTP ضد خوادم Next.js المبنية فعليًا وقاعدة بيانات MariaDB معزولة:

1. **إغلاق عزل التصدير لملاك الشبكات والمناديب (P0)**:
   - ربط `backend/src/app/api/pppoe/users/export/route.ts` و`backend/src/app/api/invoices/export/route.ts` بدالة `resolveSessionOperatorScope` و`buildPppoeScopeWhere` لضمان تقييد تصدير PDF/Excel بنطاق المناطق والراوترات المصرح بها فقط، مع استبدال ترويسة `SALFANET RADIUS` في تصدير الفواتير بـ `حضرموت رايدوس`.
2. **دقة إيرادات الكروت المباعة قبل أول تسجيل دخول (P0)**:
   - تحديث `backend/src/app/api/dashboard/stats/route.ts` لاحتساب كروت الهوتسبوت ذات الحالة `SOLD` والتي لم تُسجل دخولًا بعد (`firstLoginAt: null`) ضمن فترة `Asia/Aden` عبر `createdAt` دون ازدواجية مع الكروت ذات `firstLoginAt`.
3. **إصلاح خطأ SQL حي في تصفية الكروت المعطلة (`status=DISABLED`) (P0)**:
   - أثناء الاختبار الحي ضد MariaDB، تبيّن أن `backend/src/server/services/hotspot.service.ts` كان يطبّق فلتر `isDisabledFilter` على إحصاءات Prisma فقط دون تضمين شرط `EXISTS (SELECT 1 FROM radcheck rc WHERE rc.username = v.code AND rc.attribute = 'Auth-Type' AND rc.value = 'Reject')` داخل استعلام SQL الخام؛ تم إصلاحه والتحقق منه حيًا بإرجاع القائمة الدقيقة `['HDM0001', 'HDM0002', 'HDM0003']`.
4. **استكمال تعريب العملة اليمنية في 8 صفحات إدارة PPPoE (P1)**:
   - استبدال بقايا تنسيق `Rp` / `id-ID` / `IDR` بتنسيق الأرقام الإنجليزية مع `ر.ي` في `frontend/src/app/admin/pppoe/{addons,approvals,profiles,registrations,users}/page.tsx` و`users/{new,[id],[id]/balance}/page.tsx`.
5. **اختبار التحقق الحي الكامل عبر HTTP (`backend/tests/v5-live-http-e2e.mjs`) — 10/10 ناجح**:
   - تشغيل خادمي `frontend` (`127.0.0.1:3000`) و`backend` (`127.0.0.1:3001`) المبنيين فعليًا مع MariaDB معزولة (`127.0.0.1:3307`) والتحقق من: تسجيل الدخول الفعلي عبر NextAuth (`SUPER_ADMIN`)، دقة `GET /api/dashboard/stats` (`disabledVouchers: 3`، `totalRevenueMonth: 88250` مع تفصيل الهوتسبوت والبرودباند ولقطات الأسعار التاريخية)، تصفية `GET /api/hotspot/voucher?status=DISABLED`، حفظ واسترجاع باقة هوتسبوت مع `voucherTemplateId`، حفظ واسترجاع قالب كرت، رفض أسرار RADIUS الضعيفة (`HTTP 400`) وإخفاء `secret`/`password` في الاستجابة (`hasSecret: true`)، وظيفة الطباعة الجماعية وتعارض التطابق `409` وتنزيل CSV الموحّد، عزل تصدير `PPPoE` و`Invoices` PDF لحساب `COLLECTOR` مقيد النطاق (`mukalla_op`) بدون أي تسريب لبيانات خارج نطاقه، وعرض صفحات الواجهة بالعربية RTL (`dir="rtl"`, `lang="ar"`).
6. **نتائج الاختبارات والبناء المعتمدة لنسخة `v5-Final`**:
   - بناء `@salfanet/backend` (319 مسارًا، 0 أخطاء) وبناء `@salfanet/frontend` (0 أخطاء).
   - اختبارات العقود والوحدات (`node --test backend/tests/*.test.mjs`): **156/156 ناجح**.
   - فحص الهوية والتعريب (`node frontend/scripts/check-hadramout-branding.mjs`): **115/115 ناجح**.
   - الاختبار الحي عبر HTTP + MariaDB (`node backend/tests/v5-live-http-e2e.mjs`): **10/10 ناجح**.
   - **المصفوفة (144 بندًا)**: `126 PASS / 10 CODE_PRESENT / 8 BLOCKED`. تبقى البنود الثمانية المحددة مرتبطة بعتاد/أدوات خارجية غير متاحة في هذه البيئة المعزولة (`FreeRADIUS`، `radclient CoA`، راوترات `RouterOS v6/v7.15+` فعلية، حزمة `Flutter SDK` للتحليل وبناء APK، بوابات WhatsApp/SMS/Push الحية، واختبار الضغط متعدد الساعات على VPS). كما تمنع سياسة المتصفح المثبّت في البيئة (`/usr/bin/chromium`) فتح روابط `http://` محلية، لذا تم تنفيذ التحقق الحي عبر عميل HTTP متكامل مع الاحتفاظ بلقطات الواجهة الأربع المعتمدة.
## تحديث توحيد العملة اليمنية والتعريب الكامل عبر كل البوابات والتطبيقات (v6-Final)

تم تنفيذ جولة إغلاق شاملة (`v6-Final`) لإزالة آخر بقايا التنسيق الإندونيسي (`IDR` / `Rp` / `id-ID` / `id_ID`) عبر كامل المنظومة:

1. **تنظيف 48 ملفًا في الواجهة الأمامية (`frontend/src/{app,components,lib}`)**:
   - استبدال جميع استدعاءات `Intl.NumberFormat('id-ID', { currency: 'IDR' })` و`Rp` و`toLocaleString('id-ID')` بتنسيق الريال اليمني (`ر.ي`) والأرقام الإنجليزية (`en-US`) وتواريخ `ar-u-nu-latn` في: الصفحة الرئيسية للإدارة (`admin/page.tsx`)، الفواتير، التسويات، الإثباتات، المعزولين، الدفع اليدوي، الإحالات، طلبات الشحن، بوابة الوكيل، بوابة المحصّل، بوابة المشترك، بوابة الفني، صفحة التسجيل العام، صفحة العزل، صفحات الدفع، ومكتبات الطباعة الحرارية وطباعة الفواتير (`bluetooth-printer.ts`, `invoice-print.ts`, `voucher-print.ts`, `templateRenderer.ts`, `manifest.ts`).
2. **تنظيف 25 مسارًا في الباك إند (`backend/src/app/api/`)**:
   - توحيد تنسيق المبالغ (`en-US` و`ر.ي`) والتواريخ (`ar-u-nu-latn`) في مسارات إشعارات المشتركين والوكلاء والمحصّلين والتجديد والتقارير ورسائل واتساب.
3. **توحيد لغة التواريخ في التطبيقات الخمسة (`mobile/*/lib/`)**:
   - تحديث `initializeDateFormatting` و`DateFormat` من `'id_ID'` إلى `'ar'` في `22` ملفًا ضمن التطبيقات الخمسة (`admin_app`, `agent_app`, `collector_app`, `customer_app`, `technician_app`).
4. **اختبار منع التراجع والتحقق النهائي (`v6-Final`)**:
   - إضافة اختبار دائم في `backend/tests/v4-audit-hardening.test.mjs` يمنع عودة `currency: 'IDR'` أو `Rp {` أو `id-ID` في كامل `frontend/src` وإشعارات الباك إند، وتحديث 6 شروط قديمة في `frontend/scripts/check-hadramout-branding.mjs` لتتحقق من الريال اليمني (`12,000 ر.ي` في الطباعة الحرارية).
   - **نتائج التحقق بعد التعديلات**:
     - بناء `@salfanet/backend` و`@salfanet/frontend`: **0 أخطاء**.
     - اختبارات الباك إند (`node --test backend/tests/*.test.mjs`): **157/157 ناجح**.
     - اختبارات الهوية والتعريب (`node frontend/scripts/check-hadramout-branding.mjs`): **115/115 ناجح**.
     - فحص الصيغة لجميع السكربتات (`88` ملف `.sh` عبر `bash -n`): **0 أخطاء**.
     - تبقى البنود الثمانية العتادية/الخارجية فقط بحالة `BLOCKED` لحين تشغيلها على خادم الإنتاج وراوترات MikroTik وحزمة Flutter SDK.
## تحديث التعريب الكامل لبقايا النصوص الإندونيسية في واجهات النظام (v7-Final)

تم إجراء فحص آلي شامل لجميع صفحات ومكونات الواجهة الأمامية (`frontend/src/app` و`frontend/src/components` و`frontend/src/locales/ar.json`) وتعريب آخر بقايا النصوص الإندونيسية الظاهرة للمستخدم:

1. **تغطية 54 ملفًا في الواجهة الأمامية (`111` سلسلة نصية)**:
   - تعريب جميع النصوص الإندونيسية والمختلطة المتبقية في صفحات الإدارة (`collector-settlements`, `collectors`, `technicians`, `download-apk`, `freeradius/backup`, `hotspot/agent/deposits`, `invoices`, `kepegawaian/{gaji,kasbon,laporan}`, `keuangan`, `laporan`, `manual-payments`, `network/{routers,unified-map,vpn-client}`, `pppoe/{addons,profiles,stopped,users,users/[id]}`, `settings/{email,isolation}`, `suspend-requests`)، وبوابات المحصّل والوكيل والمشترك والفني (`collector/(portal)/*`, `agent/tickets`, `customer/{history,renewal}`, `technician/*`)، وصفحات الدفع والعزل والتسجيل العام (`daftar`, `evoucher`, `isolated`, `offline`, `pay`, `pay-manual`)، والمكونات المشتركة (`CameraPhotoInput`, `CameraViewfinder`, `InstallerFilter`, `UserDetailModal`, `QrisUnmatchedPanel`, `ao/index`, `FirstInvoicePanel`, `field/whatsapp`, `network/*`).
   - التحقق من خلو `frontend/src/locales/ar.json` بالكامل من أي قيمة إندونيسية (`0` مطابقات).
2. **نتائج التحقق بعد التعديل (`v7-Final`)**:
   - بناء `@salfanet/frontend`: **0 أخطاء**.
   - اختبارات الباك إند (`node --test backend/tests/*.test.mjs`): **157/157 ناجح**.
   - اختبارات الهوية والتعريب (`node frontend/scripts/check-hadramout-branding.mjs`): **115/115 ناجح**.
## تحديث استكمال التعريب الشامل للباك إند والتطبيقات والقوالب الافتراضية (v8-Final / v9-Final)

تم استكمال تعريب النصوص الإندونيسية عبر كامل طبقات النظام (الواجهة الأمامية، التطبيقات الخمسة، الباك إند، قوالب واتساب والبريد، وبوت تيليجرام والخدمات المجدولة):

1. **الواجهة الأمامية والتطبيقات الخمسة (`v8-Final`)**:
   - إزالة آخر 4 نصوص إندونيسية في `frontend/src` وتعريب 27 سلسلة نصية متبقية عبر التطبيقات الخمسة والمكتبة المشتركة (`mobile/*/lib` و`mobile/shared_ui/lib`) و59 إشعارًا ورسالة طباعة في 11 مسارًا بالباك إند.
2. **قوالب واتساب والبريد الإلكتروني والخدمات الداخلية (`v9-Final`)**:
   - تعريب جميع قوالب واتساب الافتراضية (`21` قالبًا في `backend/src/app/api/whatsapp/templates/route.ts`) وجميع قوالب البريد الإلكتروني الافتراضية (`10` قوالب RTL في `backend/src/app/api/settings/email/templates/route.ts`) وخدمة البريد (`email.service.ts`) وإشعارات وإيميلات تسوية المدفوعات (`order-settlement.service.ts`).
   - تعريب رسائل بوت تيليجرام (`telegram-bot.service.ts`)، والنسخ الاحتياطي عبر تيليجرام (`telegram-backup.ts`)، وإشعارات بوابة الدفع (`payment/qris-notify/route.ts`)، وخدمة الحضور (`attendance.service.ts`)، وأوصاف وتقارير المهام المجدولة (`cron/jobs.ts` و`cron/invoice-jobs.ts`).
3. **نتائج التحقق النهائية (`v9-Final`)**:
   - بناء `@salfanet/backend` و`@salfanet/frontend`: **0 أخطاء**.
   - اختبارات الباك إند (`node --test backend/tests/*.test.mjs`): **157/157 ناجح**.
   - اختبارات الهوية والتعريب (`node frontend/scripts/check-hadramout-branding.mjs`): **115/115 ناجح**.

### استكمال التعريب الشامل للواجهة والتطبيقات ومكتبات ومسارات الخادم (v10-Final)
- **الواجهة الأمامية وتطبيقات Flutter الخمسة:** تعريب جميع النصوص المتبقية في التوقيت النسبي (`timezone.ts`)، وحالات شؤون الموظفين والرواتب والسلف (`kepegawaian.ts`)، والمصروفات، وسجل الأنشطة، وبوابة المحصّل، وطباعة البلوتوث، وجميع شاشات تطبيقات Flutter الخمسة (`mobile/*/lib`).
- **مكتبات وخدمات الخادم:** تعريب تصدير الفواتير والكروت PDF (`utils/export.ts`)، ومحدد المعدل (`rateLimiter.ts`)، ومحرّك القوالب (`templateRenderer.ts`)، وقواعد التحقق (`validators/index.ts`)، وإصدارات APK (`apk-release.service.ts`)، والرواتب والسلف والحضور (`payroll/cash-advance/kepegawaian/attendance.service.ts`)، وإشعارات الدفع والعزل والجلسات (`dispatcher/push-templates/isolation-notice/telegram/voucher-order-notify.service.ts`)، ونسخ FreeRADIUS الاحتياطي (`Asia/Aden` و`ar-YE`).
- **مسارات الـ API والتقارير والتصديرات (90+ مساراً):** تعريب أعمدة تقارير الإدارة بالكامل مع العملة `(ر.ي)` في `admin/laporan/route.ts` و`keuangan/export/route.ts`، وفئات المصروفات الافتراضية، وجميع رسائل الخطأ والنجاح وإشعارات المشتركين والمحصّلين والوكلاء والفنيين ومزامنة MikroTik/RADIUS وQRIS.
- **التحقق:** اختبارات الخادم `157/157 PASS`، اختبارات الهوية والتعريب `115/115 PASS`، البناء الإنتاجي للخادم والواجهة `0` أخطاء.
