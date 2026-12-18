# تقرير تدقيق التعديلات الأخيرة ومصفوفة المرجعيات المعتمدة — حضرموت راديوس الحديث (Hadramout-Radius2)

- **التاريخ**: 2026-12-17
- **المستودع**: `https://github.com/salehbinamrat/Hadramout-Radius2.git`
- **فرع التكامل**: `integration/radius2-master`

## 1. تدقيق جميع التعديلات الأخيرة (PR #17 و#18 و#19 وجولة التكامل)

### أ. مراجعة التعديلات المستوعبة من اللقطة `5a52b97` (`PR #17`, `PR #18`, `PR #19`)
| النطاق | الملفات المفحوصة | نتيجة التدقيق | ملاحظات وإصلاحات لاحقة |
|---|---|---|---|
| **PR #17** (`02339b4`) — الاتصال المشترك لتطبيقات Flutter | `hadramout_auth.dart`, `hadramout_connection.dart`, واختباراتهما | **سليم بنيويًا وأمنيًا** | رفض `userinfo` (حتى الفارغ `@`) والمحارف الضابطة و`\`، التحقق الصارم من `apiVersion is int` و`application/json` و429/503 وCSRF الإداري وقفل تداخل الحافظة والاختبار. تبقى بوابة `flutter analyze/test` في CI. |
| **PR #18** (`31d700a` + `17db67e` + `47fafce`) — محرر القوالب | `VoucherVisualEditor.tsx`, `voucher-design-file.ts` (في الواجهتين), واختباراتهما | **سليم مع 5 تحسينات أُضيفت في هذه الجولة** | عولج تعارض تضمين Base64 داخل `htmlTemplate` (`TEXT` 65,535 بايت) مع `backgroundImage` (`LONGTEXT`)، وتحديث رسالة الخطأ، وتنظيف `<img>` الفارغ، والأداء في طباعة الدفعات. |
| **PR #19** (`27e6632`) — تعريب 12 مجموعة هوتسبوت في الإدارة | `mobile/admin_app/lib/features/resources/hotspot_resources.dart` | **سليم** | التعريب مقتصر على نصوص العرض والمساعدة؛ لم تتغير مفاتيح API أو `enum` أو الحقول المالية، ولا يوجد أي محرف تالف (`U+FFFD` = 0). |

### ب. الإشكاليات التي كشفها التدقيق وأُصلحت فعليًا في هذه الجولة
1. **إشكالية تضمين Base64 داخل `htmlTemplate` (`TEXT`)**: كانت الخلفية تتكرر داخل `htmlTemplate` المحدود بـ 65,535 بايت UTF-8 مما يمنع حفظ الخلفيات الأكبر من ~45 KB رغم أن عمود `backgroundImage` من نوع `LONGTEXT`. **الإصلاح**: استخدام العنصر النائب `{{backgroundImage}}` عند الحفظ على الخادم، مع حفظ البايتات الأصلية كاملة في `LONGTEXT` دون ضغط أو قص ودون ترحيل مخطط (`schema migration`)، وتوافق خلفي كامل للقوالب القديمة.
2. **وسم `<img src="" />` مكسور عند غياب أو رفض الخلفية**: عند استبدال `{{backgroundImage}}` بسلسلة فارغة كان يبقى وسم `<img>` فارغ يظهر كمربع صورة مكسورة في الطباعة. **الإصلاح**: إزالة وسم `<img ... src="{{backgroundImage}}" ... />` نظيفًا داخل `fillVisualVoucher` عند غياب أو عدم صلاحية الخلفية.
3. **تطبيع السلسلة الفارغة وتشديد التحقق الأمني للخلفية**: تطبيع `backgroundImage: ""` إلى `null` في `parseTemplateSave`، والتحقق من MIME وmagic bytes وحد 5 MB عبر `designImageFromDataUrl` (رفض `SVG` والروابط الخارجية بـ 400 وزيادة الحجم بـ 413)، وتحديث رسالة الحد في `VoucherVisualEditor.tsx` وإضافة فحص 5 MB على العميل قبل الإرسال.
4. **أداء طباعة دفعات الكروت (`printVoucherHtml`)**: كان توليد رموز QR المحلية في `backend/src/server/services/voucher-print.service.ts` يعمل تسلسليًا (`await` لكل كرت حتى 500 كرت). **الإصلاح**: معالجة متوازية مقيدة بدفعات من 20 كرتًا (`Promise.all`) مع الحفاظ التام على ترتيب الكروت وحدود الذاكرة، وإصلاح المحارف التالفة في نص `'غير محدود'`.
5. **ذرية حذف القالب المرتبط بالباقات (`DELETE /api/voucher-templates/[id]`)**: كان فك ربط الباقات وحذف القالب يتم باستعلامين منفصلين. **الإصلاح**: دمجهما داخل معاملة ذرية `prisma.$transaction` لمنع ترك باقات مفكوكة عند فشل الحذف.
6. **تسرب نصوص إندونيسية/تجريبية في معاينة القوالب**: استبدال `3 Jam` و`1 Hari` و`Rp` و`test-mikrotik` في `frontend/src/app/admin/hotspot/template/page.tsx` بقيم عربية صحيحة (`3 ساعات`، `يوم واحد`، `YER`، `حضرموت راديوس`) ودعم معاينة `{{backgroundImage}}`.

---

## 2. مصفوفة المرجعيات المعتمدة (مرتبة حسب الأولوية والأداء والترخيص المتحقق)

> **قاعدة الصدق المرجعي**: تم التحقق المباشر عبر Git وملف `LICENSE` من بصمة `HEAD` والترخيص للثمانية مراجع ذات الأولوية العالية أدناه. لم تُنقل أي شفرات خارجية أو تبعيات جديدة، ولم تُنسخ أي شفرات من مشاريع `GPL`/`AGPL`. بقية مداخل المكتبة الـ 67 تبقى مراجع مرشحة للفجوات المستقبلية ولم يُفحص كودها مباشرة في هذه الجولة.

| المهمة / النطاق | المرجع والرابط | SHA المتحقق (2026-12-17) | الترخيص المتحقق | الأداء / القيمة الهندسية | القرار في Radius2 | ملفات التعديل والاختبار |
|---|---|---|---|---|---|---|
| **B, C, E, F** — المعاملات الذرية وفصل الجلسات | [ISPGrid](https://github.com/ispgrid/ispgrid) | `a7ce1eb22942c7103eec45d5db41ce6f2b03300a` | **MIT** | أعلى أولوية في سلامة المعاملات الذرية ومنع الحالات الجزئية | تكييف مستقل (نمط المعاملات الذرية) | `voucher-templates/[id]/route.ts`, `voucher-template-save.ts`, `voucher-design-validation.test.ts` (PASS) |
| **B, C** — عدادات RADIUS والأداء والحدود الذرية | [ToughRADIUS](https://github.com/talkincode/toughradius) | `c883d64f537d9e60460ecedfb69cc942aac812e0` | **MIT** | مرجع عالي الأداء في عدادات المحاسبة والجلسات | قائم بالفعل (محافظ عليه دون تراجع) | `radius-quota.ts`, `radius-integrity.test.ts` (24/24 PASS) — مختبر حي `NOT_RUN` |
| **E, I** — تصميم القوالب وQR المحلي والطباعة | [Pikro](https://github.com/digino/pikro) | `d77611a044b9d813759e30efd591c3b0b0d94bd8` | **Apache-2.0** | تجربة قوالب وخلفية وQR محلي سريع | تكييف مستقل (فصل الخلفية + دفعات QR متوازية 20) | `voucher-print.service.ts`, `voucher-print-policy.ts`, `VoucherVisualEditor.tsx` (PASS) |
| **D, G, J** — عزل المواقع والصلاحيات والقراءة/الكتابة | [NetFleet](https://github.com/ITConnectGE/netfleet) | `462ceef4f54c7e64719a108068261d614ba2cbd4` | **Apache-2.0** | عزل قوي للصلاحيات والمصادر | قائم بالفعل (اختبارات العزل والـIDOR) | `radius2-isolation-privacy.test.mjs`, `security-hardening.test.ts` (PASS) |
| **B, D** — إدارة NAS المركزية والمواقع | [RADIUSdesk](https://github.com/RADIUSdesk/rdcore) | `c7059a871269ec54ca095503a85c394704db05ed` | **GPL-3.0** (أفكار فقط) | معمارية NAS متعددة المواقع | مرجع مفاهيمي فقط (ممنوع نقل الشفرة) | مختبر المواقع والراوترات المتعددة `NOT_RUN` |
| **B, F, J** — مصادقة API وعزل المشترك | [OpenWISP RADIUS](https://github.com/openwisp/openwisp-radius) | `89218f31294dfad009d3dd17c6a1b6d4ea45d0f0` | **GPL-3.0** (أفكار فقط) | فصل مصادقة الحساب عن عنوان IP/الجهاز | قائم بالفعل (ممنوع نقل الشفرة) | `mobile-connection-security.test.mjs`, `radius2-isolation-privacy.test.mjs` (PASS) |
| **D, G** — تعدد الراوترات والتشخيص | [MikroTik Manager](https://github.com/2GT-Media-Group-LLC/mikrotik-manager) | `05b4384e89e18966df6ce147c55d430385037dc0` | **AGPL-3.0** (أفكار فقط) | فصل فحص الاتصال عن نجاح المصادقة | مرجع مفاهيمي فقط (ممنوع نقل الشفرة) | مختبر RouterOS v6/v7 `NOT_RUN` |
| **B, C** — معيار FreeRADIUS 3 وRFC 2865/2866/2869/5176 | [FreeRADIUS](https://github.com/FreeRADIUS/freeradius-server) | `39442d9dc18737d992b1b223f3d13c2e1d2170e9` | **GPL-2.0** (مرجع رسمي) | المرجع الحاكم لبروتوكول المصادقة والمحاسبة وCoA | توثيق رسمي حاكم | `coa-safety.test.mjs`, `p0-behavioral-radius-and-vouchers.test.mjs` (PASS) — `freeradius -XC` الحي `NOT_RUN` |
| **A–L** — معايير الأمان والملفات والمعاملات | OWASP File Upload / REST / SSRF + Prisma Transactions | وثائق رسمية | معايير مفتوحة | التحقق بالـmagic bytes، منع SVG/SSRF، ذرية قاعدة البيانات | مطبق فعليًا في الكود | `voucher-template-save.ts`, `voucher-print-policy.ts`, `proxy.ts` (PASS) |
| بقية مداخل المكتبة (59 مدخلًا) | الفهرس المشترك المعتمد (67 مدخلًا) | غير مفحوصة مباشرة في هذه الجولة | يُشترط التحقق قبل أي اعتماد | احتياطية حسب الفجوة | مؤجل لحين ظهور فجوة فعلية | — |

---

## 3. خلاصة الإنجاز مقابل الأمر التنفيذي الرئيسي (A–L)

- **منجز ومثبت بالاختبارات والبناء الإنتاجي على Node `v24.24.0` + pnpm `11.21.0`**:
  - الحزمة **A** (التحقق الكامل من ZIP وGit وPRs #17/#18/#19، `prisma validate/generate`، `typecheck`، `lint`، وبناء الإنتاج الكامل لـ `shared-types` و`backend` و`frontend`).
  - الحزمة **E** (استيعاب #18، فصل `backgroundImage` `LONGTEXT` عن `htmlTemplate` `TEXT` دون ترحيل، حماية MIME/magic-bytes، تنظيف `<img>` المكسور، ذرية `DELETE`، وتسريع طباعة QR بدفعات متوازية من 20).
  - الحزمة **H** (115/115 فحص هوية + 357/357 ملف TS/TSX سليم + تنظيف معاينة القوالب العربية).
  - الحزم **B, C, F, G, J, K** (تأكيد عدم وجود أي تراجع في جميع الاختبارات السلوكية والأمنية والسياسات: **119/119** `.mjs` + **22/22** `tsx` + **228/228** `vitest` = **369** اختبار وحدة وسلوك وأمان ناجح بصفر أخطاء).
- **معلق لعدم توفر مكونات المختبر الحي في البيئة المعزولة (`NOT_RUN`)**:
  - اختبارات `MariaDB` و`FreeRADIUS` و`RouterOS v6/v7` الحية (LAN/VPN وCoA).
  - اختبارات الترقية المزدوجة والتراجع على `Debian VM` (`canonical-main-qualification.yml`).
  - تحليل وبناء وتوقيع تطبيقات `Flutter` الخمسة (`build-apk.yml` و`customer-native-backend-lab.yml`).
  - اختبارات الضغط التدريجية (100–5,000 مشترك).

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

## 4. مصفوفة المرجعيات القياسية النهائية (وفق القسم 4-د من الملحق المرجعي)

> ملاحظة منهجية: تفصل هذه المصفوفة بوضوح بين المعايير الرسمية والمراجع المدروسة فعليًا، وتثبت العوائق البيئية بصراحة دون أي ادعاء بتشغيل أجهزة إنتاج أو خوادم خارج بيئة البناء.

| رقم المهمة | المصدر والرابط | الترخيص | الفجوة في Radius2 | القرار | ملفات التعديل | اختبار القبول والنتيجة الفعلية | العائق البيئي (إن وجد) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| P0-01 | FreeRADIUS 3.2.x + `RFC 2865/2866/2869` (`freeradius.org`, `rfc-editor.org`) | معيار مفتوح / GPLv2 (توثيق وإعدادات فقط، دون استيراد كود) | أولوية موارد `RADIUS` ومنع تأثر المصادقة بالعمليات الثقيلة + `Gigawords` 64-bit | توثيق رسمي + تكييف مستقل | `backend/src/lib/radius-quota.ts`، `backend/src/lib/workload-guard.ts`، `scripts/systemd/` | `backend/tests/radius-quota.test.mjs` + `workload-guard.test.mjs` — **ناجح** | يتطلب التحقق من `systemd` و`buffered-sql` على خادم Debian حي |
| P0-02 | `BlastRADIUS` (`blastradius.fail`) + `RFC 2865` + RouterOS 7.15.3+ (`manual.mikrotik.com`) | معيار أمني رسمي | تثبيت `require_message_authenticator = no` لجميع الراوترات دون خيار تشديد لـ v7.15.3+ | تكييف مستقل (افتراضي `no` لتوافق v6، وخيار `auto`/`yes` لـ v7) | `backend/src/lib/radius-security-policy.ts`، `backend/src/server/services/radius/freeradius.service.ts`، `backend/src/app/api/network/routers/[id]/diagnostics/route.ts` | `backend/tests/radius-security-policy.test.mjs` — **ناجح** | يتطلب اختبار حزم فعلية مقابل راوتر MikroTik v6 وv7.15.3+ |
| P0-03 | `RFC 5176` (CoA/Disconnect) + `ISPGrid` (`github.com/ispgrid/ispgrid`) | معيار مفتوح / دراسة أنماط فقط | ضمان التحقق الصريح من `Disconnect-ACK/NAK` وعدم الخلط بين API وRADIUS | قائم بالفعل + تكييف مستقل | `backend/src/server/services/radius/coa.service.ts`، `backend/src/lib/nas-diagnostics.ts` | `backend/tests/coa.test.mjs` + `nas-diagnostics.test.mjs` — **ناجح** | يتطلب `radclient` حي وراوتر RouterOS لاستلام ACK/NAK فعليًا |
| P0-04 | `ToughRADIUS` / `daloRADIUS` / `RuoYi Radius` (دراسة أنماط المحاسبة فقط) | دراسة أنماط فقط (دون استيراد كود) | استعادة حزم المحاسبة المتأخرة عند انقطاع الاتصال ومنع تكرار أو فقدان البيانات | تكييف مستقل | `backend/src/server/services/radius/accounting-recovery.ts`، `backend/src/server/services/radius/radius-reconciliation.service.ts` | `backend/tests/accounting-recovery.test.mjs` — **ناجح** | لا يوجد عائق في اختبارات المنطق؛ يتطلب محاكاة انقطاع فعلي في المختبر |
| P0-05 | `Oxidized` (`github.com/ytti/oxidized`, #34) | Apache-2.0 (نمط تنقية الأسرار فقط) | احتمال ظهور أسرار أو كلمات مرور في رسائل أخطاء تشخيص الراوتر | تكييف مستقل | `backend/src/lib/radius-security-policy.ts`، `backend/src/app/api/network/routers/[id]/diagnostics/route.ts` | `backend/tests/radius-security-policy.test.mjs` — **ناجح** | لا يوجد |
| P0-06 | `ISPGrid` / `PHPNuxBill` (أنماط الفوترة والأسعار التاريخية) | دراسة أنماط فقط | إعادة احتساب الفواتير والكروت بالأسعار الحالية عند تعديل سعر الباقة | تكييف مستقل | `backend/src/lib/historical-pricing.ts`، `backend/prisma/migrations/20261218_p0_historical_pricing/` | `backend/tests/historical-pricing.test.mjs` — **ناجح** | يتطلب تشغيل `prisma migrate deploy` على MariaDB الإنتاجية |
| P0-07 | `OWASP API Security` + `NetFleet` (#23) | معيار مفتوح / دراسة أنماط | ضمان عزل بيانات وإيرادات وصلاحيات ملاك الشبكات والفروع | تكييف مستقل | `backend/src/server/auth/tenant-scope.ts`، `backend/src/server/auth/resolve-operator-scope.ts`، ومسارات الإدارة | `backend/tests/tenant-scope.test.mjs` — **ناجح** | لا يوجد |
| P0-08 | `OWASP MASVS` + `Android Security Tips` (`developer.android.com`) | معيار أمني رسمي | بقاء مستمع إشعارات `QRIS` الإندونيسي وصلاحية `BIND_NOTIFICATION_LISTENER_SERVICE` في `mobile/admin_app` بعد إزالة الشاشة | تكييف مستقل (إزالة كاملة للكود الميت والصلاحية الحساسة) | `mobile/admin_app/android/app/src/main/AndroidManifest.xml`، `MainActivity.kt`، `build.gradle.kts`، وحذف `qris/` | فحص عدم وجود أي مراجع `qris` في `mobile/admin_app` — **ناجح** | يتطلب `Flutter SDK` / `Gradle` في بيئة بناء APK للتحقق من تجميع الحزمة النهائية |
| P0-09 | `WCAG 2.2` + الهوية البصرية العنابية المعتمدة | معيار رسمي + قرار المالك | بقايا ألوان نيون (`text-cyber-pink` وتدرجات سماوية) وغياب شريط حالة تشغيلية حي | تكييف مستقل | `frontend/src/components/admin/LiveOpsStatusBar.tsx`، `AdminClientLayout.tsx`، `globals.css`، و8 صفحات إدارية | `check-hadramout-branding.mjs` (**115/115**) + بناء `Next.js` الإنتاجي — **ناجح** | لا يوجد |
| P0-10 | `MariaDB Docs` + `Nightingale` (#64) (تنبيهات بدون تكرار + نسخ مشفرة) | توثيق رسمي / نمط تهدئة التنبيهات | ضمان تشفير النسخ الاحتياطي AES-256-GCM وفحص استعادة دوري وتنبيهات غير متكررة | تكييف مستقل | `backend/src/server/backup/backup-crypto.ts`، `backup-restore-drill.ts`، `alert-cooldown.ts` | `backend/tests/backup-crypto.test.mjs` + `backup-restore-drill.test.mjs` — **ناجح** | يتطلب اختبار استعادة كاملة على خادم MariaDB حي |


---

## تحديث المرجعيات والتدقيق بعد التطوير (v2 — 2026-12-18)

### المرجعيات المعتمدة التي تمت الاستفادة منها فعليًا
1. **حزمة الأوامر التنفيذية الاثني عشر (`Hadramout-Radius2-Development-Commands-AR.txt` و`Radius2-All-Commands.txt`)**: أغلقت ثغرات P0 الحرجة في عزل النطاق (`tenant-scope.ts`, `resolve-operator-scope.ts`, `routers/route.ts`, `hotspot/voucher/*`)، وأسست لنزاهة الإيرادات بتوقيت عدن (`aden-period.ts`)، ومحرك طباعة 25,000 كرت بأمر واحد (`voucher-print-job.service.ts`).
2. **الأمر البصري المعتمد (`Hadramout-Radius2-UI-Command-AR.txt`)**: أعاد ترتيب الأولويات البصرية في `frontend/src/app/admin/page.tsx` لتتصدر مؤشرات الهوتسبوت الستة، تليها بطاقة الإيرادات الشاملة بالهوية العنابية `#800020`/`#580018`، ثم جدول البرودباند المختصر، مع خط `Cairo` المحلي والأرقام الإنجليزية والوضعين النهاري (`#F7F5F7`/`#FFFFFF`) والليلي (`#161318`/`#221D25`/`#F4EDF2`).
3. **مرجعيات التصميم والتشغيل (`Hadramout-Radius2-Gemini-References-AR.txt`)**: طُبِّقت مبادئ الإغلاق الآمن (Fail-Closed)، عدم تضليل حالة المراقبة (`LiveOpsStatusBar`)، إيقاف الاستعلام في الخلفية (`visibilitychange` / `refetchIntervalInBackground: false`)، وحماية ملفات CSV ضد حقن الصيغ.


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
