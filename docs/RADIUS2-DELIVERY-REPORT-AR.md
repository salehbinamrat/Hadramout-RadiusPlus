# تقرير التسليم النهائي الشامل — حضرموت راديوس الحديث (Hadramout-Radius2)

- **تاريخ التسليم**: 2026-12-17
- **الأساس المصدري**: `Hadramout-Radius2-5a52b972a6dbea57534ddbe613c690bb78d819f1.zip` (`SHA-256`: `0832f6ec9566a4ecf3d9676f294049facb76bf7c1b17cbd4e39cc7054e89557c`) — مطابق بايت-لبايت للفرع `snapshot/local-development-20261217` المستوعب لطلبات الدمج `#17` و`#18` (مع التزامين أحدث) و`#19` فوق `main` (`07dd7fa6fb091f3643c10170a68d4f28f4d7aeac`).
- **سياسة التنفيذ**: تم العمل بالكامل محليًا على الكود المصدري المرفق دون أي رفع إلى GitHub أو إنشاء فروع أو طلبات دمج عن بعد.
- **القرار النهائي**: `RELEASE_CANDIDATE` محليًا — `BLOCKED` لاعتماد `SERVER_APPROVED` لحين تنفيذ اختبارات المختبر الحي وبناء تطبيقات Flutter.

---

## 1. قائمة الملفات المعدلة والمضافة والمحذوفة فوق اللقطة المرفقة (`5a52b97`)

### أ. ملفات معدلة (33 ملفًا برمجيًا)
**1) فصل خلفية القالب (`LONGTEXT`) عن `htmlTemplate` (`TEXT`)، أمن القوالب، ذرية الحذف، وأداء الطباعة (الحزم E، J، L)**:
1. `backend/src/lib/voucher-print-policy.ts` — دعم تعويض `{{backgroundImage}}` للصور القياسية فقط (`PNG`/`JPEG`/`WebP`) وحذف وسم `<img src="{{backgroundImage}}" />` نظيفًا عند غياب أو عدم صلاحية الخلفية، مع توافق خلفي كامل للقوالب القديمة.
2. `backend/src/lib/voucher-template-save.ts` — التحقق الأمني من `backgroundImage` عبر `designImageFromDataUrl` (MIME + magic bytes + حد 5 MB، ورفض SVG والروابط الخارجية بـ HTTP 400/413)، وتطبيع السلسلة الفارغة `""` إلى `null`.
3. `backend/src/server/services/voucher-print.service.ts` — تمرير `template.backgroundImage` إلى `fillVisualVoucher`، تسريع توليد QR المحلي للدفعات (حتى 500 كرت) عبر دفعات متوازية مقيدة (`20` كرتًا لكل دفعة)، وإصلاح محارف الترميز التالفة (`غير محدود`).
4. `backend/src/app/api/voucher-templates/[id]/route.ts` — لف عملية `DELETE` (فك ربط الباقات وحذف القالب) داخل معاملة ذرية `prisma.$transaction`.
5. `backend/tests/voucher-design-validation.test.ts` — إضافة اختبارات انحدار لحفظ الخلفية المنفصلة، تطبيع السلسلة الفارغة، رفض SVG/الروابط الخارجية، وتعويض/إزالة `<img>` عند الطباعة.
6. `frontend/src/lib/voucher-visual-layout.ts` — إضافة خيار `backgroundPlaceholder?: boolean` لاستخدام `{{backgroundImage}}` عند الحفظ دون تكرار Base64 داخل `htmlTemplate`.
7. `frontend/src/components/hotspot/VoucherVisualEditor.tsx` — تفعيل `backgroundPlaceholder: true` عند الحفظ، التحقق المسبق من حد 5 MB للخلفية على العميل، وتحديث رسالة حد 64 KB لـ HTML.
8. `frontend/src/app/admin/hotspot/template/page.tsx` — دعم معاينة `{{backgroundImage}}` وتنظيف عينات المعاينة الإندونيسية/التجريبية (`3 ساعات`، `يوم واحد`، `YER`، `حضرموت راديوس`).

**2) تنظيف الأكواد والاستيرادات الميتة في الواجهة الخلفية (الحزمة L10 — تقليل تحذيرات Backend من 8 إلى 0)**:
9. `backend/src/app/api/admin/suspend-requests/[id]/route.ts` — إزالة استيراد `notifyAdmins` غير المستخدم.
10. `backend/src/app/api/admin/topup-requests/[id]/approve/route.ts` — إزالة استيراد `notifyAdmins` غير المستخدم.
11. `backend/src/app/api/admin/topup-requests/[id]/reject/route.ts` — إزالة استيراد `notifyAdmins` غير المستخدم.
12. `backend/src/app/api/agent/tickets/upload/route.ts` — إزالة استيراد `RateLimitPresets` غير المستخدم.
13. `backend/src/app/api/customer/suspend-request/route.ts` — إزالة استيراد `pushToCustomer` غير المستخدم.
14. `backend/src/app/api/customer/tickets/upload/route.ts` — إزالة استيراد `RateLimitPresets` غير المستخدم.
15. `backend/src/app/api/customer/topup-request/route.ts` — إزالة استيراد `pushToCustomer` غير المستخدم.
16. `backend/src/app/api/invoices/route.ts` — إزالة استيراد `toUTC` غير المستخدم.

**3) تعريب التسربات الإندونيسية المتبقية في شاشات الإدارة (الحزمة H1/H2)**:
17. `frontend/src/app/admin/collector-settlements/page.tsx` — تعريب أزرار وعبارات إلغاء التأكيد وإضافة المحصلين (4 مواضع).
18. `frontend/src/app/admin/hotspot/evoucher/page.tsx` — تعريب تلميح إلغاء الطلب.
19. `frontend/src/app/admin/network/vpn-client/page.tsx` — تعريب زر الإغلاق.
20. `frontend/src/app/admin/network/vpn-server/page.tsx` — تعريب رسالة عدم وجود اتصال نشط.
21. `frontend/src/app/admin/pppoe/addons/page.tsx` — تعريب عناوين وأزرار الخدمات الإضافية (3 مواضع).
22. `frontend/src/app/admin/pppoe/registrations/page.tsx` — تعريب رسالة الاحتساب التناسبي للفاتورة.
23. `frontend/src/app/admin/pppoe/stopped/page.tsx` — تعريب وصف زر إلغاء التحديد.
24. `frontend/src/app/admin/pppoe/users/new/page.tsx` — تعريب الإعدادات الإضافية وتأكيد التسجيل.
25. `frontend/src/app/admin/pppoe/users/page.tsx` — تعريب رسائل الطباعة وحذف المشترك وفحص المزامنة (5 مواضع) + تثبيت مصفوفة `users` بـ `useMemo`.

**4) تنظيف الأكواد الميتة وتحسين أداء إعادة الرسم (`useMemo`) في الواجهة الأمامية (الحزم H8 وL10 — تقليل تحذيرات Frontend من 31 إلى 19)**:
26. `frontend/src/app/admin/download-apk/page.tsx` — إزالة أيقونة `Wallet` غير المستخدمة.
27. `frontend/src/app/admin/manual-payments/page.tsx` — تثبيت مصفوفة `payments` داخل `useMemo`.
28. `frontend/src/app/agent/dashboard/page.tsx` — تنظيف تحذير المتغير غير المستخدم `_pagination`.
29. `frontend/src/app/customer/history/page.tsx` — تثبيت مصفوفة `paymentGateways` داخل `useMemo`.
30. `frontend/src/app/customer/renewal/page.tsx` — تثبيت مصفوفة `paymentGateways` داخل `useMemo`.
31. `frontend/src/app/isolated/page.tsx` — تنظيف متغير الخطأ غير المستخدم `_err`.
32. `frontend/src/app/technician/(portal)/tickets/page.tsx` — حذف ثابت `BTN_SUCCESS` الميت.
33. `frontend/src/app/technician/TechnicianPortalLayout.tsx` — إزالة أيقونة `Cpu` غير المستخدمة.
34. `frontend/src/components/cyberpunk/CyberButton.tsx` — تنظيف المعامل غير المستخدم `_glowPulse`.

### ب. ملفات مضافة (3 تقارير توثيقية في `docs/`)
1. `docs/RADIUS2-MASTER-EXECUTION-AR.md` — التقرير التنفيذي الجامع وجدول استيعاب PRs #17/#18/#19 وحالة الحزم A–L.
2. `docs/RADIUS2-REFERENCE-AND-AUDIT-AR.md` — تقرير تدقيق التعديلات الأخيرة ومصفوفة المرجعيات المعتمدة بـ SHA والترخيص المتحقق.
3. `docs/RADIUS2-DELIVERY-REPORT-AR.md` — هذا التقرير النهائي الشامل للتسليم.

### ج. ملفات محذوفة
- **0 ملفات محذوفة** من الشجرة المصدرية (لم تُحذف أي ترحيلات أو جداول أو مسارات توافق لازمة للترقية أو الاختبارات، واقتصر الحذف على الأكواد والاستيرادات الميتة المؤكدة داخل الملفات أعلاه).

---

## 2. نتائج الاختبارات والبناء على الرأس النهائي (Node `v24.24.0` + pnpm `11.21.0`)

| الفحص / المجموعة | النتيجة | الدليل الرقمي |
|---|---|---|
| `prisma validate` و`prisma generate` | **PASS** | المخطط سليم، عميل Prisma 6.19.3 مولّد بنجاح |
| `pnpm --filter @salfanet/shared-types build` | **PASS** | خروج 0 |
| `pnpm --filter @salfanet/backend typecheck` | **PASS** | 0 أخطاء |
| `pnpm --filter @salfanet/frontend typecheck` | **PASS** | 0 أخطاء |
| `pnpm --filter @salfanet/backend lint` | **PASS** | **0 أخطاء، 0 تحذيرات** (كانت 8 تحذيرات) |
| `pnpm --filter @salfanet/frontend lint` | **PASS** | **0 أخطاء، 19 تحذيرًا** (كانت 31 تحذيرًا) |
| `pnpm --filter @salfanet/backend build` | **PASS** | خروج 0 مع مخرجات `standalone` |
| `pnpm --filter @salfanet/frontend build` | **PASS** | خروج 0 مع مخرجات `standalone` |
| اختبارات P0–P4 والتحديث والعزل (`.mjs` — 15 ملفًا) | **PASS** | **119/119** ناجح |
| اختبارات الوحدات (`tsx --test` — 6 ملفات CI) | **PASS** | **21/21** ناجح (بالإضافة إلى **28/28** في `timezone.test.ts`) |
| اختبارات الأمان وRADIUS وقاعدة البيانات (`vitest` — 7 ملفات) | **PASS** | **228/228** ناجح |
| فحص الهوية والنحو (`branding` + `syntax`) | **PASS** | **115/115** فحص هوية + **357/357** ملف TS/TSX سليم |

---

## 3. المرجعيات المستفاد منها فعليًا (مع SHA والترخيص المتحقق)
- **ISPGrid** (`a7ce1eb22942c7103eec45d5db41ce6f2b03300a` — **MIT**): تكييف مستقل لنمط المعاملات الذرية في حفظ وحذف قوالب الكروت وربط الباقات.
- **Pikro** (`d77611a044b9d813759e30efd591c3b0b0d94bd8` — **Apache-2.0**): تكييف مستقل لفصل خلفية القالب عن HTML وتوليد QR محلي متوازي الدفعات.
- **ToughRADIUS** (`c883d64f537d9e60460ecedfb69cc942aac812e0` — **MIT**) و**NetFleet** (`462ceef4f54c7e64719a108068261d614ba2cbd4` — **Apache-2.0**): الحفاظ على سلامة المحاسبة وعزل الصلاحيات والمصادر مع إثبات عدم التراجع بالاختبارات.
- **RADIUSdesk** (`GPL-3.0`)، **OpenWISP RADIUS** (`GPL-3.0`)، **MikroTik Manager** (`AGPL-3.0`)، **FreeRADIUS** (`GPL-2.0`): مراجع مفاهيمية ومعيارية فقط دون نقل أي شيفرة احترامًا للتراخيص.
- **OWASP File Upload / REST / SSRF** و**Prisma Transactions**: التحقق بالـ magic bytes ومنع SVG والروابط الخارجية وذرية قاعدة البيانات.

---

## 4. المهام التي تعذر تنفيذها في البيئة المعزولة (`NOT_RUN`)
1. مختبر **MariaDB + FreeRADIUS + RouterOS v6/v7** الحي (المصادقة الفعلية PAP/CHAP/HTTP-CHAP، المحاسبة الحية، CoA/Disconnect، تجوال الكرت بين راوترين عبر LAN/VPN، والتحقق الميداني من خلو `/ip/hotspot/user` و`/ppp/secret`).
2. اختبارات الترقية المزدوجة والتراجع وإعادة التشغيل على **Debian VM** (`canonical-main-qualification.yml` عبر QEMU/KVM).
3. تحليل وبناء وتوقيع تطبيقات **Flutter الخمسة** (`flutter analyze`، `flutter test`، `build-apk.yml`، `customer-native-backend-lab.yml`) واختبار الهاتف الفعلي بالـ HTTPS وQR.
4. اختبارات الضغط التدريجية على حمل اصطناعي (100 حتى 5,000 مشترك) واختبار أجهزة Starlink/الأنتينات الحقيقية.

---

## تحديث المرحلة 4: التعريب الكامل، مفتاح اليمن (+967)، والخطوط المعتمدة من الصور المرفقة

### 1. توحيد الخطوط ومقياس الأحجام (مع الحفاظ الكامل على ألوان وهوية حضرموت راديوس)
- **الخطوط المدمجة محليًا (SIL OFL 1.1 — بدون أي طلبات خارجية لـ Google Fonts)**:
  - **خط الواجهة العربية**: `IBM Plex Sans Arabic` (الأوزان `400`, `500`, `600`, `700`).
  - **خط الأرقام والبطاقات الإحصائية (KPIs)**: `IBM Plex Mono` (الأوزان `400`, `500`, `600`, `700` مع `tabular-nums` والصفر المنقّط المطابق للصور المرفقة).
  - تم نسخ الملفات الرسمية (`*.ttf` + `OFL.txt`) إلى `frontend/src/app/fonts/` وإلى جميع تطبيقات Flutter الخمسة (`mobile/*/assets/fonts/`) وحذف ملف الخط القديم غير المستخدم `PlusJakartaSans-Variable.ttf`.
- **مقياس الأحجام المطابق للصور المرفقة**:
  - النص الأساسي: `14px` بارتفاع سطر `1.5`–`1.55`.
  - عنوان الصفحة (`h1` / `.salfanet-page-title` / `headlineMedium`): `22px–24px` بخط عريض `700`.
  - عناوين البطاقات (`h3` / `titleMedium`): `15px–16px` بوزن `600`.
  - النصوص الفرعية وأزرار الإجراءات السريعة: `12.5px–13px`.
  - أرقام مؤشرات الأداء (`displayMedium` / `.tabular-nums`): `32px` بخط `IBM Plex Mono` عريض `700`.
- تم الحفاظ بالكامل على لوحة الألوان العنابية (`#800020`) والوضع الفاتح والداكن دون نقل الألوان البرتقالية من الصور المرفقة.

### 2. تحويل مفتاح الدولة الافتراضي من إندونيسيا (+62) إلى اليمن (+967)
- **الخادم الخلفي (13 ملفًا)**: تحديث دوال تطبيع أرقام الهواتف والافتراضيات (`admin/technicians`, `admin/users`, `admin/users/[id]`, `company`, `customer/login`, `payment/create`, `pppoe/customers/bulk`, `pppoe/users/bulk`, `tickets`, `tickets/messages`, `isolation-template.service.ts`, `whatsapp.service.ts`, `duitku.service.ts`) لتعتمد `+967` / `967` مع دعم الأرقام المحلية اليمنية ذات 9 أرقام (`77xxxxxxx` / `077xxxxxxx` / `00967...`).
- **واجهة الويب (20 ملفًا + `ar.json`)**: تحديث جميع حقول الإدخال (`+967 77xxxxxxx`) وروابط `wa.me` وأمثلة القوالب.
- **تطبيقات الهاتف (6 ملفات Dart)**: تحديث دوال تنسيق واتساب في `admin_app` و`agent_app` و`collector_app` و`technician_app` من `62` إلى `967`.

### 3. استكمال التعريب الكامل
- تعريب 51 نصًا متبقيًا ومختلطًا في 34 ملفًا داخل `frontend/src/app/`.
- تعريب 142 نصًا متبقيًا ومختلطًا عبر 72 ملفًا في تطبيقات الهاتف الخمسة (`admin_app`, `agent_app`, `collector_app`, `customer_app`, `technician_app`) بما في ذلك استبدال مسميات `Salfanet Agen/Kolektor/Teknisi` بمسميات «حضرموت راديوس» العربية.

### 4. نتائج التحقق الفعلية بعد تعديلات المرحلة 4
- `check-hadramout-branding.mjs`: **115/115** ناجح (بما فيها اختبار الخطوط المدمجة ومطابقتها بين الويب وتطبيقات الهاتف، واختبارات مفتاح اليمن `967`).
- `check-source-syntax.mjs`: **357/357** ملفًا سليمًا.
- `backend/tests/*.test.mjs`: **98/98** ناجح.
- `frontend/scripts/*.test.mjs`: **21/21** ناجح.
- `tsx --test` (الوحدات): **20/20** ناجح + `timezone.test.ts`: **28/28** ناجح.
- `vitest` (14 ملف اختبار): **442/442** ناجح.
- `pnpm -r typecheck`: **0 أخطاء**.
- `backend lint`: **0 أخطاء، 0 تحذيرات**؛ `frontend lint`: **0 أخطاء، 19 تحذيرًا**.
- البناء الإنتاجي (`shared-types`, `backend`, `frontend`): **ناجح بالكامل**.
- الاختبارات البيئية الحية (`MariaDB`, `FreeRADIUS`, `RouterOS v6/v7`, `Debian VM`, `Flutter SDK`): **`NOT_RUN`** (تتطلب بيئة مختبر حية).


---

## ملحق التحديث التنفيذي النهائي — تنفيذ الأوامر المرتبة (01–12) بعد التدقيق

- **خط الأساس المصدري**: `5a52b972a6dbea57534ddbe613c690bb78d819f1` (`SHA-256`: `0832f6ec9566a4ecf3d9676f294049facb76bf7c1b17cbd4e39cc7054e89557c`)
- **إجمالي الفروق الفعلية المتحقق منها عبر `git diff --name-status 5a52b97` على الرأس النهائي**:
  - **ملفات معدلة (`M`)**: **411 ملفًا**
  - **ملفات مضافة (`A`)**: **76 ملفًا** (تشمل خط `Cairo` الرسمي محليًا مع `OFL-Cairo.txt` للويب وتطبيقات الهاتف الخمسة، الوحدات الهندسية الأربع، اختبارات الأمان والطباعة، وسكربتات التحقق وCI)
  - **ملفات محذوفة (`D`)**: **6 ملفات** (ملفات خط `PlusJakartaSans` القديمة بعد استبدالها بخط `Cairo` المحلي)
- **تحديثات الحزم والأوامر الإضافية المنفذة**:
  1. **الأمر 06 (منع تضخم ذاكرة طباعة الكروت + دقة أوضاع الدخول + منع قنابل البكسل)**:
     - توحيد حقن `backgroundImage` في `backend/src/lib/voucher-print-policy.ts` و`backend/src/server/services/voucher-print.service.ts` عبر سجل خلفيات مشترك (`createVoucherBackgroundRegistry`) يدرج كل خلفية فريدة **مرة واحدة فقط** في `<style>` لكل مستند طباعة (حتى 500 كرت) بدلاً من تكرار Base64 في كل بطاقة، مع توافق كامل مع سياسة CSP الحالية.
     - فرض سقف حجم استجابة الطباعة `MAX_PRINT_HTML_BYTES` (24 MiB) وإرجاع `HTTP 413` برسالة عربية واضحة عند التجاوز.
     - إضافة فحص رؤوس الصور الثنائي (`inspectRasterDataUrlDimensions` لـ PNG/JPEG/WebP) لمنع قنابل البكسل (`> 4096px` أو `> 16 MP`).
     - تصحيح دقة كلمات المرور عبر `resolveVoucherPrintPassword`: عدم توليد كلمة مرور مزيفة من `v.code` أبدًا في وضع `different` عند غياب `v.password` (إرجاع `HTTP 409` صريح).
     - إضافة ملف الاختبارات الجديد `backend/tests/voucher-print-safety.test.mjs` (4 اختبارات ناجحة).
  2. **الأمر 10 (تنظيف الميزات المستبعدة والنصوص الإندونيسية المتبقية في تطبيقات الهاتف الخمسة)**:
     - إزالة عناصر وقوائم التذاكر، الحضور/المناوبات/التتبع، وواجهات العزل الإداري من شاشات التنقل ولوحة التحكم وقوائم المزيد في `admin_app`، `agent_app`، `collector_app`، `technician_app`، و`customer_app`، مع إزالة بقايا النصوص الإندونيسية (`Infrastruktur`، `Topologi`، `Manajemen`، `Staf & Tim`، `Log Aktivitas`، `Footer Portal`، `Backup Database`، `Sistem & Pembaruan`، `Pembaruan Aplikasi`، `Ikuti sistem`، `Koleksi Saya`، `Kepegawaian`، `Terisolir`، `jatuh tempo`، `Ajak Teman`).
  3. **الوحدات الهندسية والهوية البصرية (الأوامر 05، 07، 08، 09، 11)**:
     - `backend/src/server/crypto/secret-vault.ts` (تشفير AES-256-GCM للأسرار)، `backend/src/server/finance/yemen-payments.ts` (البنوك والمحافظ اليمنية وتحويل العملات)، `backend/src/server/notifications/delivery-queue.ts` (طابور إعادة المحاولة وإزالة التكرار وDLQ)، و`backend/src/server/network/health-evaluator.ts` (تقييم صحة الشبكة بحدود تزامن وتهدئة تنبيهات).
     - تباين WCAG 2.2 AA للوضعين النهاري والليلي والطباعة، وتوحيد الأيقونات عبر `lucide-react` وMaterial Icons.

### نتائج الاختبارات والبناء الفعلية على الرأس النهائي
| البوابة / الفحص | النتيجة | التفاصيل الموثقة |
|---|---|---|
| `node --test backend/tests/*.test.mjs` | **PASS** | **115/115** اختبارًا ناجحًا (تشمل اختبارات الأمر 06 والوحدات الهندسية الأربع) |
| `node frontend/scripts/check-hadramout-branding.mjs` | **PASS** | **115/115** فحص هوية وعلامة تجارية ناجح (`fail 0`) |
| `node frontend/scripts/check-source-syntax.mjs` | **PASS** | **357/357** ملف TS/TSX سليم نحويًا |
| `node --test frontend/scripts/*.test.mjs` | **PASS** | **21/21** اختبارًا ناجحًا |
| `pnpm -r typecheck` | **PASS** | **0 أخطاء** لـ `@salfanet/backend` و`@salfanet/frontend` |
| `pnpm --filter @salfanet/backend build` | **PASS** | بناء إنتاج كامل لـ 309 مسارات (مع `NEXTAUTH_SECRET` مؤقت لوقت البناء) |
| `pnpm --filter @salfanet/frontend build` | **PASS** | بناء إنتاج كامل لجميع البوابات والصفحات |
| `scripts/verify-flutter-apps.sh` | **PARTIAL PASS** | تحقق كامل من خطوط `Cairo` و`OFL-Cairo.txt` للتطبيقات الـ 5 (`flutter analyze/test`: `NOT_RUN` لغياب Flutter SDK) |
| مختبر `MariaDB` / `FreeRADIUS` / `RouterOS v6/v7` / `Debian VM` | **BLOCKED / NOT_RUN** | غير متوفرة داخل بيئة التطوير المعزولة — لا يُعد النظام `SERVER_APPROVED` قبل تنفيذها فعليًا |

---

## ملحق: دليل التحقق الميداني في البيئة الخاصة (البنود الـ 21 المتبقية)

بعد استكمال جميع الأعمال البرمجية والتعريب والهوية والأمان القابلة للتنفيذ محليًا (بما في ذلك تنظيف روابط الإشعارات العميقة للتذاكر والعزل في تطبيق الإدارة، وإزالة تبويب العزل الإداري وتعريب تبويبات الشبكة في تطبيق الفني، وتعريب السلاسل المتبقية في تطبيقات الموبايل والواجهة)، تبقى **21 بوابة ميدانية (`BLOCKED/NOT_RUN`)** تُنفّذ على بيئة المختبر الخاصة بك:

### 1. بوابات الخادم وقاعدة البيانات وFreeRADIUS (Debian 12 + MariaDB + FreeRADIUS)
```bash
# التحقق من صحة قاعدة البيانات والمخطط وتشغيل البناء
pnpm install --frozen-lockfile
pnpm --filter @salfanet/backend exec prisma validate
pnpm --filter @salfanet/backend exec prisma migrate status

# تشغيل اختبارات التكامل والأمان الحية (بما فيها security-negative.test.ts على الخادم الحي)
cd backend && pnpm exec vitest run
```
- **المتحقق منه**: `B07, B12, C08, C12, D07, D11, D12, F12, G11, G12, J12, L11`.

### 2. بوابات التثبيت والترقية الآمنة والاستعادة (Debian 12 VM معزولة)
- تنفيذ تثبيت نظيف وفق `docs/INSTALL-AND-RESTORE-AR.md` (`K10`).
- تنفيذ ترقيتين متتاليتين واختبار فشل مقصود والترجيع التلقائي (`rollback`) وفق `docs/SAFE-SERVER-UPDATE.md` (`K11`).
- إعادة تشغيل الخادم (`sudo reboot`) والتحقق من عودة `MariaDB` و`FreeRADIUS` و`PM2` و`Nginx` دون فقد بيانات (`K12`).

### 3. بوابات تطبيقات الموبايل الخمسة (Flutter SDK + Android SDK + هاتف فعلي)
```bash
# فحص خطوط Cairo وتحليل واختبار shared_ui والتطبيقات الخمسة
ROOT_DIR="$PWD" bash scripts/verify-flutter-apps.sh
```
- تشغيل `flutter analyze` و`flutter test` (`I10`)، ثم بناء حزم `APK` (`I11`)، ثم اختبار مسح `QR` بالكاميرا والاتصال الحي بالخادم على هاتف Android فعلي (`I12`).

### 4. بوابات المتصفح الحي والطباعة والاعتماد النهائي (`E12, H12, L12`)
- فتح الواجهات على متصفح Chromium بدقات `320px / 360px / 390px / Desktop` في الوضعين النهاري والليلي (`H12`)، واختبار طباعة دفعة كروت على طابعة A4 وحرارية 58/80mm (`E12`)، ثم ترقية التصنيف من `RELEASE_CANDIDATE` إلى **`SERVER_APPROVED`** (`L12`).

---

## تأهيل حفظ قوالب الكروت وربطها بالباقات (اختبار MariaDB 10.11 وخادم API الفعلي)

### 1. الأسباب الجذرية التي تم اكتشافها ومعالجتها
- **توحيد فحص أبعاد الخلفية بين الحفظ والطباعة (`backend/src/lib/voucher-template-save.ts`)**: فحص أبعاد صور PNG/JPEG/WebP عبر `inspectRasterDataUrlDimensions` (حد `4096×4096` بكسل و`16M` بكسل) والتحقق من حدود `visualConfig.a4` و`visualConfig.size` وقت الحفظ، مع تحويل أخطاء MariaDB (`ER_NET_PACKET_TOO_LARGE` / `1153`، `P2003`، `P1001/P1002/P1008/P1017`) إلى رسائل عربية واضحة دون كشف أسرار الخادم.
- **مطابقة طباعة A4 الفعلية مع إعدادات المحرر المرئي (`backend/src/lib/voucher-print-policy.ts` و`backend/src/server/services/voucher-print.service.ts`)**: إضافة `buildVisualA4PrintStyle` لقراءة `visualConfig.a4` (`columns`، `marginMm`، `gapMm`) ووسوم `data-cols`/`data-margin`/`data-gap` وتوليد CSS Grid متطابق مع المعاينة، مع الإبقاء على القوالب التقليدية والطباعة الحرارية `58mm`/`80mm` دون تأثير.
- **التحقق من وجود القالب عند ربط الباقة (`backend/src/app/api/hotspot/profiles/route.ts`)**: التحقق المسبق من وجود `voucherTemplateId` في `POST`/`PUT` قبل الكتابة، وتحويل `P2003` إلى HTTP 400 برسالة عربية واضحة.
- **إصلاح المصمم المرئي (`frontend/src/components/hotspot/VoucherVisualEditor.tsx`)**: تمرير `credentials: 'include'` وحل `NEXT_PUBLIC_API_URL` في جميع طلبات API، مزامنة `linkedProfileIds` و`isDefault` من رد الخادم المؤكد فقط، تحديث كاش React Query في الصفحة الأم، وتنبيه واضح عند فتح قالب HTML تقليدي لمنع استبداله بالخطأ.
- **تأهيل صفحة القوالب والطباعة (`frontend/src/app/admin/hotspot/template/page.tsx` و`frontend/src/app/admin/hotspot/voucher/page.tsx`)**: إظهار الباقات المرتبطة في الجدول وبطاقات الجوال، إضافة ربط الباقات داخل نموذج HTML، زر نسخ مستقل وزر فتح في المصمم المرئي، التحقق من تأكيد الخادم قبل إظهار رسالة النجاح، تنظيف بقايا النصوص الإندونيسية في `DEFAULT_TEMPLATE`، وإضافة اختيار مقاس الورق (`A4` / `80mm` / `58mm`) في نافذة الطباعة.
- **مواءمة حدود Nginx (`docs/setup/CLOUDFLARE_TUNNEL_SETUP.md`)**: رفع `client_max_body_size` من `10M` إلى `50M` لتتطابق مع `deploy/nginx-salfanet.conf`.
- **سلامة التحديث من لوحة الإدارة (`frontend/vps-install/safe-update/worker.sh`)**: عدم إحداث أي انحراف في مخطط Prisma (`prisma migrate diff --exit-code` = 0 اختلاف)، وتخزين القوالب وخلفياتها وارتباطاتها بالكامل في MariaDB المشمولة بالنسخ الاحتياطي الموثق قبل كل تحديث.

### 2. مراجعة المرجعيات السبع الفعلية (الكود والترخيص والتوافق)
| المرجعية | المستودع / الالتزام | الترخيص | الملفات التي تمت مراجعتها | الاستفادة الفعلية والتوافق |
|---|---|---|---|---|
| **Pikro** | `digino/pikro` (`main` @ `d77611a044b9`) | Apache-2.0 | `web/src/components/PrintTemplateDialog.vue`، `web/src/utils/voucherTemplates/{types,voucher}.ts` | اعتماد أسلوب CSS Grid (`grid-template-columns` و`gap`) في طباعة A4 لتطابق المعاينة والطباعة، والوعي ببيانات QR. |
| **Mikhmon V3** | `laksa19/mikhmonv3` (`master` @ `0743da95b6ab`) | GPL-2.0 | `settings/vouchereditor.php`، `voucher/print.php`، `voucher/template-thermal.php` | مرجع معماري فقط (دون نسخ كود لقيود GPL-2.0): فصل مخرجات الطباعة الحرارية (`58mm`/`80mm`) عن A4 والتمييز بين `username_only` و`different`. |
| **SALFANET RADIUS** | `mikrotikscript/salfanet-radius` (`master` @ `cdfd8180d20c`) | غير محدد (No SPDX) | `backend/src/modules/voucher-templates/voucher-templates.service.ts` | تحديد قصور النسخة الأصلية (انفصال تصفير `isDefault` عن الحفظ وغياب `visualConfig`/`backgroundImage` وربط الباقات) وتجاوزه بمعاملة Prisma ذرية موحدة. |
| **Easy-HotSpot** | `sibyperiyar/Easy-HotSpot` (`Development` @ `36d70683878c`) | غير محدد (No SPDX) | `voucher.php`، `css/print.css` | مرجع معماري لعزل عناصر الواجهة بـ `@media print` وتعدد الأعمدة في طباعة الكروت. |
| **ISPGrid** | `ispgrid/ispgrid` (`master` @ `a7ce1eb22942`) | MIT | `resources/views/pdf/receipt.blade.php` | تحديد هوامش `@page` بالمليمتر وضبط الطباعة النظيفة للورق. |
| **RADIUSdesk** | `RADIUSdesk/rdcore` (`cake4` @ `c7059a871269`) | GPL-3.0 | `cake4/rd_cake/src/Controller/VouchersController.php` (`exportPdf`) | مرجع معماري فقط (دون نسخ كود لقيود GPL-3.0): تمرير إعدادات الاتجاه `RTL` وخيارات التنسيق والمقاس لدفعة الكروت المحددة. |
| **Obaid Manager** | `Hussamobeed/mikrotik-card-printer` | غير متاح | — | أعاد GitHub API رمز `HTTP 404 Not Found` (مستودع غير متاح أو خاص أو محذوف) ولم يتم اختلاق أي كود أو بصمة له. |

### 3. أدلة الاختبار المتكامل الحقيقي (MariaDB 10.11.19 + خادم API الفعلي)
تم تشغيل قاعدة **MariaDB 10.11.19** معزولة (`127.0.0.1:3307`، `max_allowed_packet=64MB`) وتطبيق جميع ترحيلات Prisma (`0_init` و`20261213_p0_central_radius_and_templates`) وتشغيل خادم الإنتاج الفعلي (`backend/.next/standalone/backend/server.js`) مع جلسة NextAuth JWT موقّعة، واجتياز جميع السيناريوهات الـ13:
1. رفض الطلبات غير المصرح بها (`HTTP 401`).
2. إنشاء قالب Smarty تقليدي افتراضي (`visualConfig: null`) وحفظه في MariaDB (`HTTP 201`).
3. إنشاء قالب مرئي جديد بخلفية PNG حقيقية (`900×420`) وكامل إعدادات `visualConfig` (الخطوط، الألوان، الأحجام، المواضع، أبعاد الكرت، شبكة A4) وربطه بباقة واحدة (`prof-1000`) والتحقق من تطابق البايتات في MariaDB.
4. تعديل القالب وإعادة حفظه وربطه بباقتين (`prof-1000` و`prof-3000`) دون فقدان أي إعداد أو بايت من الخلفية.
5. نسخ القالب إلى نسخة مستقلة دون التأثير على القالب الأصلي أو الباقات المرتبطة به أو القالب الافتراضي.
6. التحقق من رسائل الخطأ العربية الواضحة دون تسريب أسرار (باقة غير موجودة `400`، صورة `5000×100` مرفوضة وقت الحفظ `400`، ربط باقة بقالب غير موجود `400`).
7. **إيقاف وإعادة تشغيل خادم API بالكامل** ثم إعادة القراءة عبر `GET /api/voucher-templates` وإثبات استمرار القوالب وخلفياتها وإعداداتها وارتباطاتها بالباقات بنسبة 100%.
8. إنشاء كروت حقيقية في MariaDB لباقة مرتبطة (`prof-1000`) وباقة غير مرتبطة (`prof-5000`).
9. استدعاء `POST /api/hotspot/voucher/print-html` تلقائيًا دون تحديد `templateId`: اختيار قالب الباقة المرتبط تلقائيًا، إزالة تكرار الخلفية (تضمين وحيد عبر `--hr-bg-0`)، تطبيق شبكة A4 المحفوظة (`margin: 8mm`, `repeat(3, max-content)`, `gap: 3mm`)، وتوليد QR والبيانات الصحيحة.
10. طباعة حرارية `80mm` و`58mm` (`size: 80mm auto`, `size: 58mm auto`).
11. طباعة كروت الباقة غير المرتبطة (`prof-5000`) والتحقق من الرجوع التلقائي إلى القالب الافتراضي التقليدي.
12. حذف النسخة المكررة والتحقق من سلامة القالب الأصلي والباقتين المرتبطتين به والقالب الافتراضي.
13. فحص تطابق مخطط التحديث الآمن `prisma migrate diff --exit-code` على القاعدة الحقيقية: **0 اختلافات**.
---

## ملحق التدقيق العميق والتحصين التشغيلي والأمني (Post-Audit Hardening)

تم تنفيذ حزمة معالجات مستهدفة بناءً على التدقيق العميق للنظام بعد آخر تحديثات دون المساس بسير العمل أو مخطط قاعدة البيانات أو توافق التحديث الآمن (`0` انحراف في مخطط Prisma):

### 1. فك تشفير أسرار الراوترات وRADIUS عبر `SecretVault` (9 ملفات)
- ربط `decryptSecret` من `backend/src/server/crypto/secret-vault.ts` في جميع مواضع قراءة كلمات مرور وأسرار الراوترات وNAS التي كانت تقرأ القيمة الخام مباشرة:
  - `backend/src/server/services/radius/coa-handler.service.ts` (`nas.secret` و`nas.password`)
  - `backend/src/server/services/radius/freeradius.service.ts` (`nas.secret`)
  - `backend/src/app/api/agent/sessions/route.ts` (`v.router.password`)
  - `backend/src/app/api/network/routers/[id]/setup-radius/route.ts` (`router.secret`)
  - `backend/src/app/api/pppoe/profiles/sync-mikrotik/route.ts` (`router.password`)
  - `backend/src/app/api/pppoe/users/sync-audit/route.ts` (`router.password`)
  - `backend/src/app/api/pppoe/users/sync-mikrotik/route.ts` (`router.password`)
  - `backend/src/app/api/sessions/disconnect/route.ts` (`router.password`)
  - `backend/src/app/api/sessions/realtime/route.ts` (`router.password`)
- يحافظ `decryptSecret` على التوافق الكامل مع القيم النصية القديمة غير المشفرة (`passthrough`) حتى اكتمال الترحيل دون انقطاع.

### 2. تنظيف سياسة أمان المحتوى (CSP) من النطاقات الإندونيسية
- إزالة نطاقات بوابات الدفع الإندونيسية (`api.midtrans.com`، `app.midtrans.com`، `app.sandbox.midtrans.com`، `api.xendit.co`، `sandbox.duitku.com`، `passport.duitku.com`، `sandbox.tripay.co.id`، `tripay.co.id`) من `frontend/next.config.ts`.
- إزالة نطاقات مزودي واتساب الإندونيسيين (`api.fonnte.com`، `api.wablas.com`، `api.kirimi.id`) و`cloudflareinsights.com` من `backend/src/proxy.ts`.

### 3. ربط طابور الإشعارات ومراقبة صحة الشبكة بالمهام المجدولة (Cron)
- تسجيل وتشغيل مهمتي `delivery_queue_flush` (استدعاء `WhatsAppService.drainDeliveryQueue`) و`network_health_monitor` (استدعاء `evaluateNodeHealth` مع `AlertCooldownTracker` بتهدئة 15 دقيقة) في `backend/src/server/cron/jobs.ts` و`backend/src/app/api/cron/route.ts`.

### 4. توحيد مراجع الدفع اليمنية وتعريب بقايا النصوص الإندونيسية
- تطبيع أرقام الحسابات والمراجع في `backend/src/app/api/agent/deposit/manual-request/route.ts` عبر `normalizePaymentReference` من `yemen-payments.ts` وتعريب جميع رسائل الخطأ والإشعارات والردود بعملة الريال اليمني (`YER`).
- تعريب بقايا النصوص الإندونيسية في `frontend/src/app/admin/pppoe/stopped/page.tsx` و4 شاشات إنتاجية في `mobile/admin_app/lib/` (`crud_list_screen.dart`، `entity_tile.dart`، `dashboard_provider.dart`، `report_screens.dart`).

### 5. أدلة التحقق والبناء بعد التحصين
- إضافة اختبار ارتداد في `backend/tests/secret-vault.test.mjs` يثبت استدعاء `decryptSecret` في جميع الملفات التسعة وخلو ترويسات CSP من النطاقات الإندونيسية.
- `node --test backend/tests/*.test.mjs`: **119/119 نجاح**.
- `tsx --test tests/voucher-design-validation.test.ts tests/voucher-design-file.test.mjs`: **8/8 نجاح**.
- `node frontend/scripts/check-hadramout-branding.mjs`: **115/115 نجاح**.
- `node frontend/scripts/check-source-syntax.mjs`: **357/357 نجاح**.
- `node --test frontend/scripts/*.test.mjs`: **21/21 نجاح**.
- فحص الأنواع (`tsc --noEmit`) وبناء الإنتاج (`build`) لكل من `@salfanet/backend` و`@salfanet/frontend`: **نجاح كامل (0 أخطاء)**.

---

## ملحق الاستقرار التشغيلي وسلامة البيانات واستمرارية الخدمات (11 ضابطًا تشغيليًا)

تم دمج الضوابط التشغيلية الإحدى عشرة مباشرة في البنية القائمة دون إنشاء معمارية موازية أو تكرار للخدمات، مع الحفاظ على التوافق الكامل مع مركزية الكروت، وتعدد الشبكات، والهوية العنابية (`#800020`)، وخط `Cairo` المحلي، وتطبيقات الهاتف الخمسة:

1. **أولوية محرك RADIUS والمصادقة والمحاسبة**:
   - إضافة إعدادات أولوية نظام `systemd` في `deploy/freeradius/freeradius-priority.conf` (`CPUWeight=500`, `IOWeight=500`, `Nice=-5`, `OOMScoreAdjust=-500`, `LimitNOFILE=65536`).
   - إضافة تكوين طابور `buffered-sql` المقاوم لانقطاع قاعدة البيانات في `deploy/freeradius/buffered-sql-resilience.conf` وتصحيح المنطقة الزمنية في `deploy/ecosystem.config.js` إلى `Asia/Aden`.
2. **عزل الأحمال ومنع استحواذ شبكة واحدة (Bulkhead & Per-Network Fairness)**:
   - إنشاء `backend/src/server/runtime/workload-guard.ts` وتفعيله فعليًا في مسارات: إنشاء الكروت بالجملة (`/api/hotspot/voucher/bulk`)، طباعة الكروت (`/api/hotspot/voucher/print-html`)، تصدير التقارير (`/api/hotspot/rekap-voucher/export`)، والنسخ الاحتياطي (`/api/backup/create`)، مع إعادة `HTTP 429` و`Retry-After` ورسالة عربية واضحة عند التشبع.
3. **معالجة انقطاع الراوترات واستعادة المحاسبة دون فقدان أو تكرار**:
   - إنشاء `backend/src/server/services/radius/accounting-recovery.ts` بآلية الارتفاع الرتيب (Monotonic High-Watermark Deduplication) وربطه بـ `radius-reconciliation.service.ts`.
   - ربط `decryptSecret` في `backend/src/app/api/radius/accounting/route.ts` للتحقق من أسرار NAS المشفرة.
4. **مركز مراقبة صحة النظام والشبكة الموحد**:
   - إنشاء المسار `backend/src/app/api/admin/system/health-center/route.ts` لمراقبة MariaDB وFreeRADIUS والـ API والنسخ الاحتياطي المشفر وموارد الخادم (CPU/RAM/Disk) وحالة `workloadGuard` وصحة الراوترات المقيّدة بنطاق المشغل.
   - تحديث شاشة `frontend/src/app/admin/network/health/page.tsx` إلى واجهة عربية RTL بهوية `#800020` تعرض حالة الخدمات والموارد والراوترات.
5. **النسخ الاحتياطي التلقائي المشفر والاستعادة الفعلية الموثقة**:
   - إنشاء `backend/src/server/crypto/backup-crypto.ts` (تغليف ثنائي `HRBK1` بضغط `gzip` وتشفير `AES-256-GCM` وتدقيق `SHA-256` يفشل بإغلاق آمن عند العبث أو خطأ المفتاح).
   - ربطه فعليًا بـ `backend/src/server/services/backup.service.ts` للتشفير والتحقق التلقائي عند الإنشاء (`.sql.gz.enc`) وفك التشفير الشفاف عند الاستعادة مع التوافق الكامل مع النسخ القديمة `.sql.gz` و`.sql`.
6. **حفظ الأسعار التاريخية للكروت والاشتراكات**:
   - إضافة أعمدة إضافية اختيارية (`snapshotCostPrice`, `snapshotSellingPrice`, `snapshotResellerFee` على `hotspotVoucher` و`snapshotMonthlyPrice` على `pppoeUser`) في `backend/prisma/schema.prisma` مع ترحيل MariaDB المتكرر بأمان `backend/prisma/migrations/20261218_p0_historical_pricing/migration.sql`.
   - إنشاء `backend/src/server/finance/historical-pricing.ts` وربطه بجميع نقاط إنشاء الكروت الأربعة (`hotspot.service.ts`، `agent/generate-voucher`، `hotspot/voucher/bulk`، `order-settlement.service.ts`) وجميع تقارير الإيرادات (`rekap-voucher`، `rekap-voucher/export`، `agent-report`).
7. **السجل الرقابي للعمليات الإدارية والمالية وعزل ملاك الشبكات**:
   - إنشاء `backend/src/server/auth/tenant-scope.ts` و`backend/src/server/auth/resolve-operator-scope.ts` لتطبيق عزل بيانات وصلاحيات وإيرادات ملاك الشبكات والفروع على التقارير والتشخيص ومركز الصحة وسجل الأنشطة.
   - تطوير `activity-log.service.ts` و`/api/admin/activity-logs` لدعم التصفية بحسب المالك والشبكة والفرع والمستخدم والحالة والنطاق الزمني.
8. **معالج تشخيص وفحص MikroTik وRADIUS للقراءة فقط**:
   - ترقية `backend/src/app/api/network/routers/[id]/diagnostics/route.ts` إلى وضع القراءة فقط الصارم (`readOnly: true`, `noProductionMutation: true`) مع فحص عميق اختياري (`?deep=1`) مقصور على أوامر `/print` وفحص سر NAS والمحاسبة وتوفر `radclient` للـ CoA، ودمجه تفاعليًا في شاشة مركز الصحة.
9. **أدلة التحقق والبناء**:
   - إضافة اختبار `backend/tests/stability-and-controls.test.mjs` (6 اختبارات تتحقق من الوحدات والربط الفعلي بالمسارات).
   - `node --test backend/tests/*.test.mjs`: **125/125 نجاح**.
   - `tsx --test tests/voucher-design-validation.test.ts tests/voucher-design-file.test.mjs`: **8/8 نجاح**.
   - `node frontend/scripts/check-hadramout-branding.mjs`: **115/115 نجاح**.
   - `node frontend/scripts/check-source-syntax.mjs`: **357/357 نجاح**.
   - `node --test frontend/scripts/*.test.mjs`: **21/21 نجاح**.
   - فحص الأنواع (`tsc --noEmit`) وبناء الإنتاج (`build`) لكل من `@salfanet/backend` و`@salfanet/frontend`: **نجاح كامل (0 أخطاء)**.

---

## ملحق معالجة ملاحظات التدقيق العميق (8 معالجات حرجة وأمنية وتشغيلية)

1. **استعادة النسخ الاحتياطية المشفرة `.sql.gz.enc` وبث التنزيل وحارس الأحمال**:
   - تحديث `backend/src/app/api/backup/restore/route.ts` لقبول `.sql.gz.enc` و`.enc` وربطه بـ `workloadGuard`.
   - تحويل `backend/src/app/api/backup/download/[id]/route.ts` إلى بث متدفق من القرص (`createReadStream`) لمنع استنزاف الذاكرة وتصحيح `Content-Type`.
   - ربط `POST /api/backup` و`POST /api/telegram/test-backup` بحارس الأحمال `workloadGuard`.
2. **حفظ السعر التاريخي لاشتراكات PPPoE وتوليد الفواتير**:
   - حفظ `snapshotMonthlyPrice` عند إنشاء الاشتراك في `pppoe.service.ts` و`registrations/[id]/approve` و`pppoe/users/bulk` و`pppoe/users/sync-mikrotik`.
   - ربط `resolveSubscriptionMonthlyPrice` في `backend/src/app/api/invoices/generate/route.ts`.
3. **استدعاء استعادة المحاسبة المتأخرة فعليًا**:
   - استدعاء `reconcileDelayedAccountingPackets` داخل `runReconciliation` في `radius-reconciliation.service.ts` لإدراج تدقيق إزالة تكرار حزم المحاسبة ضمن تقرير التسوية.
4. **فك تشفير كلمة مرور وسر الراوتر وتقييد النطاق في فحص الاتصال**:
   - ربط `decryptSecretSafe` و`resolveSessionOperatorScope` في `backend/src/app/api/radius/connection-status/route.ts`.
5. **توسيع عزل ملاك الشبكات (`resolveSessionOperatorScope`)**:
   - تطبيقه في `network/routers` و`hotspot/voucher` (مع حماية `POST` بـ `workloadGuard`) و`hotspot/agent-report` و`radius/connection-status`.
6. **تعطيل مسارات الميزات المستبعدة وبوابات الدفع الإندونيسية برد `410 Gone`**:
   - تعطيل `payment/duitku-methods` و`payment-gateway/qris-mandiri` و`admin/attendance` و`admin/tracking/live` و`tickets/dispatch` و`network/splices` مع الإبقاء على البيانات التاريخية.
7. **استثناء ترحيلات Prisma في `.gitignore`**:
   - إضافة `!backend/prisma/migrations/**/*.sql` لمنع تجاهل ملفات الترحيل مستقبلًا.
8. **تدوير مفاتيح تشفير النسخ الاحتياطي وتنبيه مركز الصحة**:
   - دعم `BACKUP_ENCRYPTION_LEGACY_KEYS` في `backup-crypto.ts` وإظهار `dedicatedKeyConfigured` وتحذير عربي في `/api/admin/system/health-center` عند عدم تعيين `BACKUP_ENCRYPTION_KEY` مستقل.
- **أدلة التحقق**: `node --test backend/tests/*.test.mjs`: **126/126 نجاح**، `tsc --noEmit` للخادم والواجهة: **0 أخطاء**، بناء الإنتاج `@salfanet/backend`: **نجاح كامل**.

---

## ملحق الإغلاق النهائي للبقايا البرمجية وسكربت الجاهزية المسبق

- **تعميم عزل ملاك الشبكات (`resolveSessionOperatorScope`)**: تفعيله على `dashboard/stats` (مع تعريب أسماء الأشهر)، `keuangan/transactions`، و`pppoe/users` (مع تعريب رسائل التحقق المتبقية).
- **إغلاق جميع المسارات المستبعدة المتبقية (20 نقطة نهاية إضافية برد `410 Gone`)**: `admin/shifts`، `admin/shift-roster`، `attendance/me/**`، `tracking/**`، `tickets/**`، `network/cables/**`، و`network/cores` مع الحفاظ على الجداول التاريخية.
- **تنظيف تطبيق الإدارة (`mobile/admin_app`)**: إزالة اختصار «كاشير QRIS» الإندونيسي واستبدال وصف بوابات الدفع الإندونيسية بوسائل الدفع اليمنية وتعريب «الجلسات النشطة» في `dashboard_screen.dart` و`more_menu_screen.dart`.
- **سكربت فحص الجاهزية التشغيلية المسبق (`scripts/preflight-check.sh`)**: سكربت للقراءة فقط يتحقق قبل الإطلاق الإنتاجي من المفاتيح الأمنية (`NEXTAUTH_SECRET`، `SECRET_VAULT_KEY`، `BACKUP_ENCRYPTION_KEY`)، المنطقة الزمنية `Asia/Aden`، الأدوات المطلوبة (`radclient`، `mysqldump`، `nginx`)، ملف أولوية FreeRADIUS، مساحة القرص، وحالة ترحيلات Prisma.
- **أدلة التحقق النهائية**: `node --test backend/tests/*.test.mjs`: **127/127 نجاح**، فحص `tsc --noEmit` للخادم والواجهة: **0 أخطاء**، فحص `bash -n scripts/preflight-check.sh`: **نجاح**، بناء الإنتاج `@salfanet/backend`: **نجاح كامل**.

---

## ملحق الاستمرارية المتقدمة: فحص الاستعادة الدوري والتنبيهات الاستباقية وحارس الأحمال الموزّع

- **فحص الاستعادة الدوري غير التدميري (`runBackupRestoreDrill`)**:
  - إضافته في `backend/src/server/services/backup.service.ts` للتحقق من فك تشفير آخر نسخة احتياطية مشفرة (`.sql.gz.enc` أو `.sql.gz` أو `.sql`) وبصمة `SHA-256` وبنية ملف SQL دون المساس بقاعدة MariaDB الإنتاجية، مع تسجيل النتيجة في `activityLog`.
  - تسجيله كمهمة أسبوعية مجدولة `backup_restore_drill` (الأحد 3:00 صباحًا) في `cron/jobs.ts` و`api/cron/route.ts` وعرض آخر نتيجة (`lastRestoreDrill`) مباشرة في `/api/admin/system/health-center`.
- **تنبيهات استباقية بتهدئة (`AlertCooldownTracker`) داخل `network_health_monitor`**:
  - مراقبة امتلاء القرص (> 85%)، وتوقف حزم محاسبة RADIUS لأكثر من 15 دقيقة مع وجود راوترات نشطة، وفشل آخر نسخة احتياطية، مع تسجيل وتنبيهات عربية محكومة بالتهدئة لمنع التكرار المزعج.
- **دعم التوسع متعدد العمليات في حارس الأحمال وإصلاح أولوية `REDIS_URL`**:
  - تصحيح أولوية قراءة `process.env.REDIS_URL` وتصدير `getRedisClient()` في `backend/src/server/cache/redis.ts`.
  - إضافة `acquireDistributedWorkload()` في `backend/src/server/runtime/workload-guard.ts` لتنسيق حدود الأحمال عبر Redis عند التوسع لأكثر من عملية مع تراجع سلس للذاكرة المحلية عند عدم توفر Redis.
- **أدلة التحقق**: `node --test backend/tests/*.test.mjs`: **128/128 نجاح**، `tsc --noEmit` للخادم والواجهة: **0 أخطاء**، بناء الإنتاج `@salfanet/backend`: **نجاح كامل**.


---

## 9. تحسينات المظهر وتوحيد الهوية البصرية (UI & Theme Unification)

- **شريط الحالة التشغيلية الحي (`LiveOpsStatusBar`)**: شريط مدمج أعلى لوحة الإدارة (RTL) يعرض حالة `FreeRADIUS` وعدد الجلسات النشطة، وحالة آخر نسخة احتياطية مشفرة، واستهلاك القرص، مع رابط مباشر لمركز مراقبة الصحة (`/admin/network/health`) وتحديث دوري كل 60 ثانية للمشرفين المخوّلين فقط.
- **إزالة بقايا النيون وتوحيد الألوان الدلالية (`#800020`)**:
  - استبدال جميع بقايا `text-cyber-pink` في 7 صفحات إدارية (`hotspot/agent`، `hotspot/profile`، `pppoe/areas`، `pppoe/profiles`، `pppoe/users`، `settings/isolation/mikrotik`، `whatsapp/providers`) بدرجات وردية/عنابية متزنة (`text-rose-700 dark:text-rose-400`).
  - توحيد تدرجات صفحة مركز تطبيقات الهاتف (`download-apk`) بهوية العنابي `#800020` بدلاً من تدرجات السماوي.
  - تهدئة متغيرات الألوان الموروثة (`--color-cyber-*`) في `globals.css` وإضافة أصناف مساعدة للأرقام الجدولية المتراصة (`hr-mono-num`) وتثبيت رؤوس الجداول (`thead.hr-sticky th`).
- **استكمال تعريب مهام الكرون**: إضافة الاسم والوصف العربيين وترجمة الجدول الأسبوعي لمهمة `backup_restore_drill` في `frontend/src/lib/cron-display-ar.ts`.
- **التحقق الشامل**: اجتياز فحص الهوية (`115/115`)، فحص صياغة الواجهة (`358` ملفًا بدون أخطاء)، اختبارات الواجهة (`21/21`)، اختبارات الخادم (`128/128`)، فحص الأنواع (`tsc --noEmit`: 0 أخطاء)، وبناء Next.js الإنتاجي بالكامل.
