# حالة التطوير والقبول المحلي 24.0.2

تغطي المصفوفة 144 بندًا في 12 حزمة. أُدرج نص القبول الأصلي بالإنجليزية منعًا لتغيير المعنى. تقدّم قيود الأرشيف المحلي على أي مقارنة بعيدة في A01 وL11. لا تعني نتيجة محلية جاهزية تشغيلية. تشير أدلة المجموعة إلى الملفات والاختبارات ذات الصلة، ولا تثبت وحدها كل بند فيها. عند غياب دليل جديد خاص، يعرض حقل الفجوة وصف النسخة السابقة موسومًا بوضوح.

**مثبت محليًا** 14 · **جزئي** 106 · **متوقف** 16 · **منفّذ بلا تحقق كافٍ** 8

اكتمل جرد الأساس A. تتقدم K وJ على B وF وD، ويعتمد E على D، وتخدم عقود D وF تطبيقات H وI. تتطلب التجارب الميدانية B وG تجهيز C. يبقى اعتماد L معلقًا حتى إغلاق الشروط الحرجة.

[مصفوفة قابلة للفرز](docs/verification-v24.0.2/requirements.csv) · [اختبارات التنفيذ](VERIFICATION-REPORT.md) · [بنود اللوحة 12.1–12.14](PANEL-UPDATE-QUALIFICATION.md) · [السجل السابق](V24.0.1-MASTER-DEVELOPMENT-STATUS.md)

## A — الأساس والجودة (P0)

[`package.json`](package.json) · [`scripts/test-local.mjs`](scripts/test-local.mjs) · [`.github/workflows/check-web.yml`](.github/workflows/check-web.yml) · [المرجع](docs/ROADMAP.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| A01 مطابقة مصدر العمل | مثبت محليًا | الشجرة المحلية مطابقة للمرفق ذي 2248 ملفًا | حُسم محليًا. المطابقة عن بعد مستبعدة صراحة | الأصل والأقفال | Reconcile archive and local working tree only. Remote comparison excluded. |
| A02 جرد المكونات | مثبت محليًا | عدّ المسارات والصفحات وملفات الخدمات وتغطية عقود التطبيقات في اختبارات الجذر | جرد ملفات، لا يثبت تشغيل كل مسار | الأصل والأقفال | inventory services, screens, APIs and background jobs. |
| A03 ربط المتطلبات بالأدلة | مثبت محليًا | 144 معرّفًا فريدًا و14 بندًا فرعيًا للتحديث | النتيجة تخص اكتمال التسجيل | الأصل والأقفال | map requirements to evidence. |
| A04 خط الأساس | مثبت محليًا | اختبارات الأساس والبناء، ثم إعادة الاختبارات بعد التعديلات | النطاق البرمجي المتاح فقط | الأصل والأقفال | run available baseline tests and builds. |
| A05 توافق الاعتماديات | جزئي | Next 16.3.5 وFlutter 3.47.9 وGradle 8.14.3 | تحذيرات التتبّع وإصدارات Android المستقبلية | الأصل والأقفال | inspect dependency and runtime compatibility. |
| A06 فصل منطق التطبيق | جزئي | scripts/test-local.mjs ونتائج البناء | استكمال المراجعة عبر جميع الخدمات<br>سابقًا في 24.0.1 — فُصل التحقق من الهجرات وعرض نقص الأسعار عن التنفيذ والعرض. | الأصل والأقفال | separate domain logic from UI and transport where justified. |
| A07 توحيد القواعد | جزئي | scripts/test-local.mjs ونتائج البناء | استكمال المراجعة عبر جميع الخدمات<br>سابقًا في 24.0.1 — تحقق مشترك للهجرات وسجل حالة موحّد للوحة. لم يوحّد كل منطق الواجهات. | الأصل والأقفال | consolidate duplicated business rules. |
| A08 صدق رسائل النتائج | جزئي | scripts/test-local.mjs ونتائج البناء | استكمال المراجعة عبر جميع الخدمات<br>سابقًا في 24.0.1 — اختبار فقدان الرد وتعذر قراءة حالة التحديث. بقية العقود تحتاج تغطية. | الأصل والأقفال | standardize error contracts and truthful success reporting. |
| A09 البيئة | جزئي | scripts/test-local.mjs ونتائج البناء | استكمال المراجعة عبر جميع الخدمات<br>سابقًا في 24.0.1 — فحص مساحة وسجل وحالة قبل التبديل. لم تنفذ إعدادات مضيف حقيقي. | الأصل والأقفال | audit configuration and environment validation. |
| A10 الكود المتقادم | جزئي | scripts/test-local.mjs ونتائج البناء | استكمال المراجعة عبر جميع الخدمات<br>سابقًا في 24.0.1 — استبدال مرجعَي اختبار متقادمين وأمر اختبار غير فعّال. لا حذف عام. | الأصل والأقفال | identify obsolete code with dependency evidence. |
| A11 أسماء الخدمات | مثبت محليًا | استمرار أسماء وحدات PM2 الأربع ومشغّل hadramout-update | تثبيت الوحدات على خادم مستقل يتبع L10 | الأصل والأقفال | preserve legacy service names where compatibility requires them. |
| A12 توثيق التقدم | مثبت محليًا | REFERENCE-TRACEABILITY.md وسجل التغييرات | التسجيل فقط، لكل مرجع قيد مستقل | الأصل والأقفال | establish a concise progress and reference ledger. |

## B — راديوس والمحاسبة الشبكية (P0)

[`backend/src/app/api/radius`](backend/src/app/api/radius) · [`backend/src/server/services/radius`](backend/src/server/services/radius) · [`backend/tests/v24-radius-local.cjs`](backend/tests/v24-radius-local.cjs) · [المرجع](docs/RADIUS2-REFERENCE-AND-AUDIT-AR.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| B01 سلطة RADIUS وSQL | جزئي | PAP عبر UDP إلى FreeRADIUS ثم REST وSQL | لم تُراجع مادّيًا كل بروتوكولات NAS | K، J، NAS | Make FreeRADIUS and central SQL authoritative for RADIUS authentication, authorization and accounting. |
| B02 منع النسخ المحلي | جزئي | اختبارات مركزية الكروت وعزل مسار الإدارة المحلية | مقارنة مخازن الراوتر قبل الإنشاء والاستيراد والمزامنة والاستعادة وبعدها | K، J، NAS | prevent creation, copying, synchronization or restoration of RADIUS accounts into Hotspot Users, PPP Secrets or User Manager, including indirect and background paths. |
| B03 فصل الإدارة المحلية | جزئي | رفض راوتر غير مفعّل أو بوضع غير RADIUS ورفض الغموض | ملكية كل مسار إدارة محلية في جهاز متعدد المواقع | K، J، NAS | keep explicit local-management mode separate, with ownership and mode checks; reject ambiguous accounts. |
| B04 الأنماط الثلاثة | جزئي | نجحت الأنماط الثلاثة عبر REST وUDP | Hotspot على v6 وv7 وتوافق بروتوكول الدخول | K، J، NAS | validate username-only, identical username/password and different username/password modes end to end, without weakening protocol security. |
| B05 ثبات التفعيل | مثبت محليًا | منافسة 12 طلبًا نتج عنها تفعيل واحد. تكرار REST لم يغيّر توقيته | ثابت محليًا على قاعدة الاختبار | K، J، NAS | validate first-use activation and immutable activation timestamps. |
| B06 الانتهاء والتعليق والتجديد | جزئي | access-policy.ts وv242-radius-wire.cjs | يلزم انتقالات إضافية على أجهزة حقيقية<br>سابقًا في 24.0.1 — رفض بعد الانتهاء في REST. لم يُختبر التجديد والتعليق عبر جهاز. | K، J، NAS | enforce expiration, renewal, suspension and rejection. |
| B07 الوقت والكوتا | جزئي | فحص عدادات 64 بت وتواريخ الانتهاء | جميع حالات الزمن وحصص الاتجاهين وباقات بلا حدود | K، J، NAS | enforce time, data, upload/download and unlimited quotas accurately. |
| B08 التكرار وتأخر المحاسبة | جزئي | Start وInterim وStop مكرر وInterim متأخر عبر UDP | إعادة تشغيل NAS والتفاف العدادات ميدانيًا | K، J، NAS | handle duplicate, delayed and out-of-order accounting packets and counter rollover. |
| B09 الجلسات المسموحة | جزئي | access-policy.ts وv242-radius-wire.cjs | يلزم انتقالات إضافية على أجهزة حقيقية<br>سابقًا في 24.0.1 — اختبارات الربط مع NAS والصفحات. لم تختبر إعادة الاتصال على جهازين. | K، J، NAS | verify simultaneous-use limits and session reconciliation. |
| B10 أمر الفصل | جزئي | اختبار ACK وNAK والرد الملتبس | إثبات فصل فعلي وإعادة المحاولة على الراوتر | K، J، NAS | implement supported CoA/disconnect with confirmed outcomes and safe retry behavior. |
| B11 عزل NAS | جزئي | عنوان مصدر الحزمة ورفض المصدر غير المطابق قبل التفعيل | تدوير الأسرار وتضارب المواقع وNAT | K، J، NAS | verify NAS and tenant isolation and shared-secret handling. |
| B12 اعتماد v6 وv7 | متوقف | access-policy.ts وv242-radius-wire.cjs | يلزم انتقالات إضافية على أجهزة حقيقية<br>سابقًا في 24.0.1 — يلزم Hotspot وPPPoE وجرد مستقل للحسابات على الجهازين. | K، J، NAS | qualify real authentication/accounting on RouterOS v6/v7 for Hotspot and PPPoE; prove no RADIUS accounts appear locally. |

## C — الراوتر والمواقع (P0/P1)

[`backend/src/server/services/mikrotik`](backend/src/server/services/mikrotik) · [`backend/src/server/auth/tenant-scope.ts`](backend/src/server/auth/tenant-scope.ts) · [`backend/tests/coa-safety.test.mjs`](backend/tests/coa-safety.test.mjs) · [المرجع](RADIUS2_REFERENCE_REPORT_AR.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| C01 جرد المواقع | جزئي | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — بيانات راوترات معزولة في المختبر وفحص تطابق NAS. | K، مختبر شبكة | multi-site and multi-router inventory with unique identities. |
| C02 بيانات الاتصال | جزئي | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — اختبار secret-vault وعرض البيانات المحدودة دون تدوير مفاتيح حقيقية. | K، مختبر شبكة | secure credential storage and redaction. |
| C03 مهايئ RouterOS | متوقف | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — لا مقارنة استجابات فعلية بين الإصدارين. | K، مختبر شبكة | version-aware RouterOS API adapter. |
| C04 الصحة والمهلات | جزئي | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — health-evaluator ومهلات اللوحة. إعادة اتصال أجهزة ميدانية معلقة. | K، مختبر شبكة | connection health, timeouts and bounded retries. |
| C05 نجاح الأمر | جزئي | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — اختبار إقرار الفصل الصريح مستقل عن توفر البرنامج. | K، مختبر شبكة | distinguish reachable device from successful command. |
| C06 إنشاء NAS | جزئي | مطابقة عنوان المصدر براوتر RADIUS فريد نشط | تسجيل آمن في أسطول حقيقي | K، مختبر شبكة | controlled NAS registration and configuration validation. |
| C07 اتصال مواقع خاصة | متوقف | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — تحتاج شبكة مواقع وVPN مختبرية. | K، مختبر شبكة | support independent geographically separated sites through secure private connectivity. |
| C08 استمرار الخدمة المحلية | متوقف | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — يلزم قطع WAN مختبري مع بقاء مسار RADIUS المحلي. | K، مختبر شبكة | preserve local authentication during WAN outage when the server remains reachable. |
| C09 انقطاع موقع بعيد | متوقف | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — لم تختبر استعادة المسار. الموقع الذي فقد مساره الوحيد لا يضمن المصادقة. | K، مختبر شبكة | diagnose remote-site path loss without inventing offline authentication. |
| C10 الواجهات والحركة | متوقف | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — لا أجهزة مرجعية لمقارنة العدادات. | K، مختبر شبكة | monitor interfaces, traffic and router resources. |
| C11 نسخ إعدادات الأجهزة | متوقف | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — لم تسحب أو تستعد إعدادات أي راوتر. | K، مختبر شبكة | safe backup/configuration workflows with explicit authorization for live writes. |
| C12 تأهيل الشبكة | متوقف | v242-nas.test.mjs واختبارات نطاق الراوتر | يلزم قياس ميداني بإصدارين وصلاحيات منفصلة<br>سابقًا في 24.0.1 — يلزم مختبر LAN وVPN وانقطاع وعودة على v6 وv7. | K، مختبر شبكة | qualify LAN/VPN, reconnection and v6/v7 compatibility without production disruption. |

## D — المشتركون والكروت (P1)

[`backend/src/server/services/hotspot.service.ts`](backend/src/server/services/hotspot.service.ts) · [`backend/src/server/services/pppoe.service.ts`](backend/src/server/services/pppoe.service.ts) · [`backend/src/app/api/hotspot`](backend/src/app/api/hotspot) · [المرجع](docs/ROADMAP.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| D01 دورة المشترك | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — اختبار صفحات الجلسات وقواعد PPP. لا مسار كامل للمشترك. | B، F، K | complete subscriber lifecycle and search. |
| D02 الباقات والأسعار | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — تغيير سعر الباقة بعد إصدار الكرت مع حفظ اللقطة التاريخية. | B، F، K | package definitions, pricing and service associations. |
| D03 السرعة المحددة والمفتوحة | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — نتيجة REST للسرعة المحددة واختبارات سياسة الحقل. لا قياس نقل. | B، F، K | defined bandwidth or unrestricted speed according to package policy. |
| D04 سياسة الصلاحية | جزئي | فحص الموعد الدقيق واستثناءات PPPoE المصرّح بها | مقارنة كل الباقات وتجديداتها على الأجهزة | B، F، K | validity and activation policies. |
| D05 إنشاء دفعات | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — اختبارات القوالب والتفرد وبيانات الاختبار. إدخال الحمل المباشر لا يثبت واجهة الإصدار. | B، F، K | single and bulk voucher creation with uniqueness. |
| D06 الاستيراد والتصدير | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — session-export-policy وحدود الطباعة. لا قياس لكل الصيغ. | B، F، K | import/export with validation and bounded processing. |
| D07 التجديد والتعليق الذرّي | منفّذ بلا تحقق كافٍ | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — لم يُنفذ سيناريو تعارض كامل. | B، F، K | renewal and suspension with atomic state transitions. |
| D08 تعريف الحالات | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — انتقال انتظار ونشط ومنتهي ورفض لاحق. حالة البيع المنفصلة تحتاج اختبارًا. | B، F، K | accurate active/unused/expired status definitions. |
| D09 تاريخ الاستهلاك | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — فحص عدادات ونطاق وصفحات دون تسجيل مصدر الحزم الفعلي. | B، F، K | session and usage history. |
| D10 الإجراءات الجماعية | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — اختبارات قائمة للمجال وحدود الطباعة دون تشغيل عمليات إدارية حية. | B، F، K | safe bulk operations with scope checks and audit logs. |
| D11 بوابة العميل | جزئي | v24-radius-local.cjs ومسارات الكروت | لم تغطّ كل الأدوار والانتقالات<br>سابقًا في 24.0.1 — فحوص المصدر واللغة والربط. لم تدخل جلسة مشترك ميداني. | B، F، K | customer portal, account isolation and billing visibility. |
| D12 الإنشاء حتى الانتهاء | جزئي | توليد عينة والدخول بأوضاع مختلفة ورفض المنتهي عبر REST | حلقة بيع حقيقية وإعادة الاتصال على الجهاز | B، F، K | verify complete create-to-authenticate-to-expire workflow. |

## E — القوالب والطباعة (P1)

[`frontend/scripts/voucher-editor-browser.mjs`](frontend/scripts/voucher-editor-browser.mjs) · [`backend/src/server/services/voucher-print.service.ts`](backend/src/server/services/voucher-print.service.ts) · [`backend/tests/v24-print-live.cjs`](backend/tests/v24-print-live.cjs) · [المرجع](docs/VOUCHER-VISUAL-EDITOR-PLAN.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| E01 رفع الخلفية | جزئي | Chromium لملف صورة وحالة استيراد غير صالحة | حدود الخادم والملكية المتعددة في النشر | D، Chromium وطابعة | fix background upload and image size handling. |
| E02 صورة المصدر | جزئي | تصدير الصورة وإعادة تحميل نفس بايتات العينة | تنوع النسب والأجهزة | D، Chromium وطابعة | preserve original image and aspect ratio. |
| E03 إعادة فتح التصميم | جزئي | voucher-editor-browser.mjs وv24-print-live.cjs | تتبّع كامل من جلسة أخرى حتى الورق<br>سابقًا في 24.0.1 — إعادة فتح في المتصفح واسترجاع مستقل من MariaDB. يلزم مسار واحد متصل. | D، Chromium وطابعة | reliable template persistence and reopening. |
| E04 المواضع والخط | جزئي | voucher-editor-browser.mjs وv24-print-live.cjs | تتبّع كامل من جلسة أخرى حتى الورق<br>سابقًا في 24.0.1 — PDF يثبت الخط والحدود في عينات. لا قياس شامل لكل تنسيق. | D، Chromium وطابعة | element positions, dimensions, typography and alignment. |
| E05 ربط الباقة | جزئي | voucher-editor-browser.mjs وv24-print-live.cjs | تتبّع كامل من جلسة أخرى حتى الورق<br>سابقًا في 24.0.1 — اختبارات المعاملة والرجوع عند إخفاق الربط. | D، Chromium وطابعة | template assignment per package. |
| E06 تعارض الحفظ | جزئي | قفل التحرير أثناء الحفظ ورفض استجابة لقالب مختلف | تعارض متزامن من جلستين مستقلتين | D، Chromium وطابعة | prevent concurrent-save conflicts. |
| E07 QR محلي | مثبت محليًا | قراءة 9 رموز QR من ملفات PDF بعد التصيير عند 203 dpi | نجح برمجيًا. الكاميرا ضمن I10 | D، Chromium وطابعة | local QR generation without credential leakage to external services. |
| E08 المعاينة | جزئي | voucher-editor-browser.mjs وv24-print-live.cjs | تتبّع كامل من جلسة أخرى حتى الورق<br>سابقًا في 24.0.1 — قياسات الأبعاد والخط وغياب التجاوز على عينة. | D، Chromium وطابعة | accurate previews and print layouts. |
| E09 A4 والطباعة الحرارية | جزئي | PDF بثلاثة مقاسات وتضمين الخط العربي | طابعة حرارية فعلية وهوامش القص | D، Chromium وطابعة | A4 and existing thermal printer workflows where supported. |
| E10 الدفعات وPDF | جزئي | voucher-editor-browser.mjs وv24-print-live.cjs | تتبّع كامل من جلسة أخرى حتى الورق<br>سابقًا في 24.0.1 — حدود الحجم واستئناف مهمة اصطناعية. لم تطبع دفعة فعلية كبيرة. | D، Chromium وطابعة | PDF and batch export with bounded resource use. |
| E11 سلامة العرض وأنماط الكرت | جزئي | voucher-editor-browser.mjs وv24-print-live.cjs | تتبّع كامل من جلسة أخرى حتى الورق<br>سابقًا في 24.0.1 — اختبارات voucher-print-safety وv24-regressions. طباعة PDF منفصلة. | D، Chromium وطابعة | protect rendering from injection and ensure all three credential modes print correctly. |
| E12 مسار متصل للطباعة | جزئي | متصفح المحرر وطباعة قالب من DB في تجربتين | دورة واحدة تشمل كاميرا وطابعة | D، Chromium وطابعة | test upload, edit, save, reopen, assign, generate, preview, export and print as one functional workflow; distinguish physical printer verification from PDF verification. |

## F — المحاسبة المالية (P0/P1)

[`backend/src/server/finance`](backend/src/server/finance) · [`backend/tests/v24-mariadb-live.ts`](backend/tests/v24-mariadb-live.ts) · [`frontend/src/app/admin/hotspot/agent-report/page.tsx`](frontend/src/app/admin/hotspot/agent-report/page.tsx) · [المرجع](docs/ACCOUNTING-EXPORT-REFERENCE-01.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| F01 تثبيت السعر | جزئي | لقطات الأسعار وقت أول استخدام في MariaDB | مراجعة كل مسارات كتابة العمليات | D، J، K | immutable historical prices for new transactions. |
| F02 إظهار السعر غير المعلوم | جزئي | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — تمييز القيم الناقصة في الويب والجوال. لم تُملأ سجلات قديمة. | D، J، K | recover legacy prices only from trustworthy original records; flag unknown values instead of fabricating them. |
| F03 مسارات الكتابة | جزئي | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — اختبارات تفعيل وقيود وإيصالات وحجز. لم تشمل كل مسار مالي. | D، J، K | inspect backend/src/server/finance/historical-pricing.ts and every financial write path. |
| F04 مطابقة الإجماليات | جزئي | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — عزل إجمالي المبيعات وعدد القيم غير المثبتة مع تزامن الكتابة. يبقى اختلاف أساس الفترة بين التقارير. | D، J، K | unify dashboard, voucher, invoice and report totals. |
| F05 العملة والدقة | جزئي | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — قيم صحيحة بالريال واختبارات التحويل القائمة. لا إثبات لكل الكسور والتقريب. | D، J، K | use precise decimal arithmetic and explicit currency semantics. |
| F06 أرصدة الوكلاء | جزئي | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — قيد عمولة وتفاصيل نقص السعر. تصفية ميدانية معلقة. | D، J، K | reseller balances, commissions and settlements. |
| F07 الفواتير | جزئي | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — رفض تعارض القيمة والحجز مرة واحدة وتسوية إيصال واحد. | D، J، K | invoices, renewals and payment records. |
| F08 نقاط البيع | جزئي | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — قيود البيع واختبارات مجال الوكيل. لم يختبر جهاز بيع. | D، J، K | POS and voucher sales with scoped permissions. |
| F09 تحصيل المحصل | جزئي | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — فحوص النطاق وتواريخ التسوية وواجهات. لا تنفيذ على Android. | D، J، K | collector workflows and reconciliation. |
| F10 الحماية من التكرار | جزئي | 8 تسويات بإيصال واحد و10 حجوزات بفائز واحد ورفض تغيير الطريقة | اختبار الطرق الأخرى وبوابة دفع معتمدة | D، J، K | atomic transactions, idempotency and duplicate-submission protection. |
| F11 التصحيحات المحاسبية | منفّذ بلا تحقق كافٍ | invoice-receipt.ts وv24-mariadb-live.ts | لم تُسوّ كل القنوات والأدوار الفعلية<br>سابقًا في 24.0.1 — اختبار تراجع المعاملة لا يثبت دورة قيد عكسي معتمد. | D، J، K | auditable reversals and corrections rather than destructive history edits. |
| F12 مطابقة تحت التزامن | جزئي | 40 قراءة مع 40 تغييرًا وفترات عدن و4 أسعار منها صفر | تسوية شاملة تشمل العكس والاسترداد | D، J، K | verify financial consistency, historical-price stability and concurrent operations. |

## G — المراقبة والألياف (P1)

[`backend/src/server/services/monitoring.service.ts`](backend/src/server/services/monitoring.service.ts) · [`backend/src/app/api/network/starlink`](backend/src/app/api/network/starlink) · [`frontend/src/lib/tracking-default-map.ts`](frontend/src/lib/tracking-default-map.ts) · [المرجع](docs/features/OLT-SNMP-REFERENCE.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| G01 صحة النظام | جزئي | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — فحص صحة التطبيق وقاعدة الاختبار. لا تحقق من كل مؤشر. | C، طراز الجهاز | accurate dashboard health and availability indicators. |
| G02 موارد الراوتر | متوقف | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — بحاجة لمقارنة قياس الجهاز عند المصدر. | C، طراز الجهاز | router CPU, memory, uptime, interface and traffic metrics. |
| G03 آخر قراءة سليمة | منفّذ بلا تحقق كافٍ | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — لا سلسلة زمنية لأجهزة حقيقية. | C، طراز الجهاز | site/device status and last successful observation. |
| G04 استطلاع الحالة | جزئي | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — مهلات وفقد اتصال في اللوحة وفحوص متابعة الفني. | C، طراز الجهاز | bounded polling, timeouts and offline-state handling. |
| G05 التنبيه والتعافي | منفّذ بلا تحقق كافٍ | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — لا محاكاة دورة تنبيه كاملة. | C، طراز الجهاز | alert thresholds, deduplication and recovery. |
| G06 جرد Starlink | جزئي | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — اختبارات starlink-diagnostics لحالة الجرد دون اتصال بجهاز. | C، طراز الجهاز | preserve and improve existing Starlink device inventory. |
| G07 قياسات Starlink | متوقف | Starlink inventory ومقارنة README للمصدر غير الرسمي | لا محطة مصرح بها لقراءة القياسات | C، طراز الجهاز | supported local Starlink telemetry, availability and traffic indicators; mark unavailable metrics honestly. |
| G08 تعرف OLT | جزئي | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — عينة HSGQ G02ID فقط. لا تعميم على الشركات الأخرى. | C، طراز الجهاز | vendor-aware OLT/ONU SNMP discovery. |
| G09 قدرة الضوء وحالة ONU | متوقف | مطابقة عمود .36 وعمود .4 بتعريفين مختلفين | يلزم إثبات القراءات والوحدات على firmware محدد | C، طراز الجهاز | optical levels and ONU online/offline state with verified OIDs. |
| G10 مهام الفني | جزئي | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — فحوص التعيين ومسارات الجوال. يلزم مسار تذكرة كامل. | C، طراز الجهاز | technician tickets, assignments and operational history. |
| G11 خريطة السويري | جزئي | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — المركز المعتمد موجود دون تغيير واختبار العرض الافتراضي قائم. لم تُثبت مواقع أجهزة. | C، طراز الجهاز | preserve map functionality and approved default area Al-Suwairi (منطقة السويري), without fabricating coordinates or device locations. |
| G12 التأهيل | جزئي | starlink-diagnostics.test.ts وolt/profiles.ts | يلزم مصدر قياس معتمد وزمن مرجعي<br>سابقًا في 24.0.1 — اختبار عينة SNMP تم دون اتصال فعلي. | C، طراز الجهاز | validate monitoring with representative equipment or fixtures and label unverified physical-device capabilities. |

## H — واجهات الويب (P1)

[`frontend/src/app/admin`](frontend/src/app/admin) · [`frontend/scripts/check-hadramout-branding.mjs`](frontend/scripts/check-hadramout-branding.mjs) · [`frontend/scripts/invoice-arabic-browser.mjs`](frontend/scripts/invoice-arabic-browser.mjs) · [المرجع](docs/PROFESSIONAL_REFINEMENT_PLAN.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| H01 الهوية والتنقل | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — فحص الهوية والمسارات وعينة تسجيل الدخول. | D، F، عقد API | preserve existing approved navigation and product identity. |
| H02 حالات الكروت | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — فحوص تصنيف وملخصات. لا مطابقة كل شاشة مع مجموعة ضخمة. | D، F، عقد API | dashboard totals for all vouchers, active, expired and other defined states. |
| H03 المتصلون والجلسات | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — اختبار استعلامات NAS لا يثبت مطابقة كل عداد بمصدره. | D، F، عقد API | accurate online subscribers, routers, sessions and resource indicators. |
| H04 الحالات الفارغة والأخطاء | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — متصفح للفواتير والتحديثات مع أخطاء وتأخير. | D، F، عقد API | consistent loading, empty, error and offline states. |
| H05 العربية والأرقام | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — إصلاح الزمن النسبي وحقول التقارير. لا شهادة شاملة لكل اللغات في المشروع. | D، F، عقد API | Arabic RTL and English digits. |
| H06 الثيم | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — حفظ المظهر وفحوص الألوان. لم تراجع كل صفحة في الوضعين. | D، F، عقد API | consistent dark glossy red/burgundy and bright white day/night themes. |
| H07 الشاشات الصغيرة والكبيرة | جزئي | صفحة الدخول وواجهة الفواتير بعرض 393 و1440 | بقية التخطيطات وأحجام الأجهزة | D، F، عقد API | responsive phone and desktop layouts. |
| H08 الوصول | منفّذ بلا تحقق كافٍ | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — لا تدقيق شامل للقارئ الصوتي والتباين والتنقل بلوحة المفاتيح. | D، F، عقد API | accessible controls, labels, keyboard and contrast. |
| H09 الفلاتر والصفحات | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — اختبار فلاتر الفواتير وحدود تصدير الجلسات. | D، F، عقد API | consistent search, filters, pagination and bulk actions. |
| H10 الملخص المالي | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — إبراز نقص اللقطات وعرض السعر الموثق فقط. | D، F، عقد API | clear financial and network summaries. |
| H11 كثافة العرض | جزئي | Chromium وServerUpdatePanel وواجهة الفواتير | يلزم التحقق عبر بقية الشاشات وحالاتها<br>سابقًا في 24.0.1 — تعديلات موضعية وتقليل التكرار في تفاصيل تقارير الإدارة. | D، F، عقد API | remove unnecessary visual clutter without redesigning working screens. |
| H12 المتصفح واللقطات | جزئي | لقطتا دخول حيّتان وتدفقات Chromium محلية | بقية المسارات ومراحل الخادم الفعلية | D، F، عقد API | validate actual browser workflows and representative screenshots; no mock success or placeholder production screens. |

## I — تطبيقات الجوال (P1)

[`mobile`](mobile) · [`mobile/scripts/api-contracts.test.mjs`](mobile/scripts/api-contracts.test.mjs) · [`mobile/scripts/financial-report-contracts.test.mjs`](mobile/scripts/financial-report-contracts.test.mjs) · [المرجع](docs/NATIVE_APK_REDESIGN_IMPLEMENTATION_PLAN.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| I01 الإدارة | جزئي | admin_app، 151 اختبارًا | التحكم التشغيلي على جهاز | H، K، Android | administrator app: authorized system operations. |
| I02 الوكيل | جزئي | agent_app، 29 اختبارًا | مطابقة الرصيد وحركة البيع على جهاز | H، K، Android | agent app: voucher creation, sales and balances. |
| I03 العميل | جزئي | customer_app، 81 واختبار HTTP إضافي مع انقطاع وعودة | تجربة Wi-Fi والتجديد والتخزين الآمن الفعلي | H، K، Android | customer app: account, Wi-Fi, usage, invoices and renewals. |
| I04 المحصّل | جزئي | collector_app، 34 اختبارًا | تسوية فعلية مع دور المحصّل | H، K، Android | collector app: collection and reconciliation. |
| I05 الفني | جزئي | technician_app، 18 اختبارًا | تحديث التذكرة من جهاز وفحص المزامنة | H، K، Android | technician app: tickets, devices and assignments. |
| I06 عقود JSON | جزئي | تحليل Flutter وحزمة اختبارات الدور | يلزم جهاز حقيقي مع API وصلاحيات الدور<br>سابقًا في 24.0.1 — اختبار أعمدة تقارير الإدارة وحصر أنماط المسارات. لا إثبات لكل الاستجابات. | H، K، Android | shared UI and API contracts. |
| I07 اختيار الخادم | جزئي | انقطاع وعودة proxy محلي لتطبيق العميل | تبديل TLS وVPN لجميع الأدوار | H، K، Android | secure local/remote server configuration and reconnect. |
| I08 الهوية والجلسات | جزئي | تحليل Flutter وحزمة اختبارات الدور | يلزم جهاز حقيقي مع API وصلاحيات الدور<br>سابقًا في 24.0.1 — فحص مسارات CookieJar وBearer الثابت. يلزم اختبار الانتهاء والتجديد. | H، K، Android | authentication, role isolation, session expiration and secure token storage. |
| I09 الهوية العربية | جزئي | تحليل Flutter وحزمة اختبارات الدور | يلزم جهاز حقيقي مع API وصلاحيات الدور<br>سابقًا في 24.0.1 — تصحيح شاشات التقارير وبيانات اختبارها. لا تشغيل شامل. | H، K، Android | Arabic RTL, English digits, day/night consistency. |
| I10 الكاميرا والرمز والطابعات | متوقف | تحليل Flutter وحزمة اختبارات الدور | يلزم جهاز حقيقي مع API وصلاحيات الدور<br>سابقًا في 24.0.1 — تحتاج أجهزة مع الأذونات المناسبة. | H، K، Android | camera/QR/printing only where existing or approved and supported. |
| I11 بناء APK | مثبت محليًا | نجح بناء 5 من 5 APK تجريبية. انظر android.json | لا توقيع توزيع. اعتماد الأجهزة مستقل | H، K، Android | build all five APKs after relevant tests; use authorized signing configuration and distinguish unsigned builds. |
| I12 التوافق التشغيلي | متوقف | تحليل Flutter وحزمة اختبارات الدور | يلزم جهاز حقيقي مع API وصلاحيات الدور<br>سابقًا في 24.0.1 — تحتاج أجهزة Android وخادم اختبار مستقل. | H، K، Android | qualify real app-to-server workflows and Android compatibility; do not claim hardware tests without devices. |

## J — قاعدة البيانات والأداء (P0/P1)

[`backend/prisma/migrations`](backend/prisma/migrations) · [`backend/tests/v24-query-benchmark.ts`](backend/tests/v24-query-benchmark.ts) · [`deploy/check-migration-history.mjs`](deploy/check-migration-history.mjs) · [المرجع](docs/MIGRATION_ROADMAP.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| J01 أوامر المخطط | مثبت محليًا | فحص install-pm2.sh وinstall-app.sh وdeploy.sh واختبارات الترتيب | مسارات التثبيت والترقية المدروسة فقط | MariaDB وRedis | remove destructive production schema commands, including prisma db push --accept-data-loss in frontend/vps-install/install-pm2.sh if confirmed. |
| J02 سلامة الهجرات | جزئي | نشر تسع هجرات وتكرار بدون فرق وسجل نسخة استعادة | عينة تاريخية مُجازة تمثل إصدارات أقدم | MariaDB وRedis | standardize safe ordered migrations and baseline existing databases. |
| J03 فهارس P0 | مثبت محليًا | هجرة الفهارس من أصل تسع هجرات ضمن تسلسل نشر كامل وخطط EXPLAIN | مؤكد لقاعدة جديدة مختبرية | MariaDB وRedis | ensure indexes including 20261213_hadramout_p0_indexes.sql are actually applied. |
| J04 خطط radacct | جزئي | v242-multi-router.ts وcheck-migration-history.mjs | يلزم حمل طويل على مخطط تاريخي مستعاد<br>سابقًا في 24.0.1 — وصول ref وrange لعينة ضيقة. لا تعميم على كل التوزيعات. | MariaDB وRedis | optimize radacct queries with execution plans. |
| J05 تجميع قيمة الكروت | مثبت محليًا | مطابقة التجميع وسحب الصفوف عند الأحجام الأربعة | نطاق التجميع المالي المختبر | MariaDB وRedis | replace unbounded voucher-value retrieval in backend/src/server/services/hotspot.service.ts with safe database-side aggregation. |
| J06 تجميع اللوحة | جزئي | v242-multi-router.ts وcheck-migration-history.mjs | يلزم حمل طويل على مخطط تاريخي مستعاد<br>سابقًا في 24.0.1 — عينة الإيرادات وتوقيت عدن وعزل الراوتر. ليست كل الشاشات. | MariaDB وRedis | optimize dashboard COUNT/SUM/GROUP BY while preserving historical prices and tenant scope. |
| J07 الصفحات والاستعلامات المتكررة | جزئي | v242-multi-router.ts وcheck-migration-history.mjs | يلزم حمل طويل على مخطط تاريخي مستعاد<br>سابقًا في 24.0.1 — فحص الحدود للجلسات. يتبقى التحليل الشامل. | MariaDB وRedis | eliminate N+1 queries and unbounded pagination. |
| J08 التقارير الثقيلة | جزئي | v242-multi-router.ts وcheck-migration-history.mjs | يلزم حمل طويل على مخطط تاريخي مستعاد<br>سابقًا في 24.0.1 — قياس لقطة الكروت وحدود طباعة وتصدير. لا اختبار كل الملفات الكبيرة. | MariaDB وRedis | optimize large exports and reports. |
| J09 إبطال Redis | منفّذ بلا تحقق كافٍ | v242-multi-router.ts وcheck-migration-history.mjs | يلزم حمل طويل على مخطط تاريخي مستعاد<br>سابقًا في 24.0.1 — لم تُختبر تغييرات الصلاحية أو الأسعار مع شبكة Redis مستقلة. | MariaDB وRedis | review Redis invalidation and prevent stale authorization or financial values. |
| J10 حدود الموارد | جزئي | v242-multi-router.ts وcheck-migration-history.mjs | يلزم حمل طويل على مخطط تاريخي مستعاد<br>سابقًا في 24.0.1 — قياس RSS وحدود الطباعة. لا تجربة استنزاف الطوابير. | MariaDB وRedis | bound pools, jobs, queues and memory. |
| J11 قياس الأحجام الأربعة | مثبت محليًا | multi-router.jsonl بخطتين وأربع طلبات متزامنة و3 جولات لكل قياس | المقارنة بين استراتيجيتين على نفس النسخة فقط | MariaDB وRedis | benchmark representative 1k/10k/50k/100k voucher datasets, recording latency, memory and query plans before/after. |
| J12 سلامة الهجرة والتزامن | جزئي | v242-multi-router.ts وcheck-migration-history.mjs | يلزم حمل طويل على مخطط تاريخي مستعاد<br>سابقًا في 24.0.1 — نشر متكرر ومطابقة واستعادة ومعاملات متزامنة. لا ترقية أثناء كتابة حية. | MariaDB وRedis | verify migration integrity and concurrency under representative workloads; no invented benchmark numbers. |

## K — ضوابط التطبيق وحماية البيانات (P0)

[`backend/src/server/auth`](backend/src/server/auth) · [`backend/src/server/middleware`](backend/src/server/middleware) · [`backend/tests/p0-tenant-scope-isolation.test.mjs`](backend/tests/p0-tenant-scope-isolation.test.mjs) · [المرجع](docs/MAINTENANCE_ROADMAP.md)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| K01 فرض الأذونات | جزئي | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — تغطية الانحدار القائمة لمجموعة مسارات. لا ادعاء شمول 459 ملفًا. | جلسات وهوية ووكيل | server-side authorization on every sensitive API. |
| K02 حدود المستأجر | جزئي | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — اختبارات النطاق مع بيانات اصطناعية وتقييد التقارير. | جلسات وهوية ووكيل | tenant isolation and object ownership. |
| K03 تعطيل الحساب والجلسة | جزئي | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — اختبارات قائمة محدودة. لم يكتمل مسار الإلغاء على الأجهزة. | جلسات وهوية ووكيل | fail-closed token validation and revoked/disabled account handling. |
| K04 ملفات الارتباط وطلبات المتصفح | جزئي | حماية طلب تحديث اللوحة واختبارات ملفات الارتباط | استكمال التحقق خلف Nginx ونطاقات النشر | جلسات وهوية ووكيل | secure cookies, CSRF and restrictive CORS. |
| K05 الوكيل العكسي والحدود | منفّذ بلا تحقق كافٍ | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — لم يُشغّل Nginx في بنية نشر حقيقية. | جلسات وهوية ووكيل | trusted proxy headers and rate limits. |
| K06 معالجة المدخلات | جزئي | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — اختبارات صيغ مالية وتواريخ وطباعة. لا تعميم. | جلسات وهوية ووكيل | input validation, parameterized SQL and safe output rendering. |
| K07 الرفع والحجم | جزئي | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — رفض صور غير صالحة وصون المعاينة في Chromium. | جلسات وهوية ووكيل | upload validation, path safety and size limits. |
| K08 البيانات الحساسة | جزئي | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — حزمة من ملفات المصدر وأمثلة الإعداد فقط مع اختبارات الخزنة القائمة. لا تدوير حي. | جلسات وهوية ووكيل | secrets management, credential rotation readiness and log redaction. |
| K09 حسابات الخدمات | منفّذ بلا تحقق كافٍ | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — لا تأهيل لصلاحيات Debian أو شبكات التشغيل. | جلسات وهوية ووكيل | least-privilege service accounts and restricted network exposure. |
| K10 الأثر الإداري والمالي | جزئي | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — قيود مالية واحدة وسجل حالة. لم تراجع كل العمليات. | جلسات وهوية ووكيل | auditable administrative and financial operations. |
| K11 اعتماد التبعيات | جزئي | قفل pnpm وإعادة التحقق من أقفال Flutter وأدوات Android | لم يكتمل تقييم سلامة جميع التبعيات | جلسات وهوية ووكيل | dependency and vulnerability review with justified remediation. |
| K12 انحدار الضوابط | جزئي | اختبارات العزل والجلسات وواجهة التحديث | يلزم تغطية جميع الموارد ضمن بنية النشر<br>سابقًا في 24.0.1 — اختبارات المشروع المعزولة فقط. لا تدخل في نظام قائم. | جلسات وهوية ووكيل | functional security regression checks; never expose production credentials or perform intrusive tests against live systems. |

## L — التحديث والتسليم (P0)

[`frontend/vps-install/safe-update`](frontend/vps-install/safe-update) · [`deploy/deploy.sh`](deploy/deploy.sh) · [`frontend/scripts/update-panel-browser.mjs`](frontend/scripts/update-panel-browser.mjs) · [المرجع](docs/radius2-historical-reference-lock.json)

| البند والنطاق | الحكم | التنفيذ أو دليل الفحص | الفجوة أو حدود الدليل | يعتمد على | معيار القبول |
|---|---|---|---|---|---|
| L01 مصدر التحديث | جزئي | لوحة حقيقية وطلب محلي بتفويض مختبري | المشغّل الحقيقي ومسار النسخة السابقة | J، K، Debian ومفتاح الناشر | prioritize safe update from administration panel; preserve the configured canonical update source for future authorized releases, but use local fixtures only in this task. |
| L02 التثبيت والترقية | جزئي | PANEL-UPDATE-QUALIFICATION.md وworker.sh | ينقص تمرين المشغّل على مضيف Debian مستقل<br>سابقًا في 24.0.1 — ضوابط تمهيدية للهجرات والحساب ومساحة القرص. لم ينفذ تثبيت فعلي. | J، K، Debian ومفتاح الناشر | unify clean installation and upgrade entry points and preserve existing configurations. |
| L03 هوية محلية | مثبت محليًا | VERSION وpackage.json وGit محلي وبيان بحجم وبصمة tar | لا هوية على القناة الرسمية | J، K، Debian ومفتاح الناشر | version, commit SHA, tree and SHA-256 release identity. |
| L04 توثيق مصدر الإصدار | جزئي | توقيع Ed25519 مختبري ورفض العبث وخفض النسخة | مفتاح الناشر وتمرين سلسلة الاعتماد | J، K، Debian ومفتاح الناشر | authenticate release manifest and reject unauthorized or incompatible packages. |
| L05 شروط البدء | جزئي | PANEL-UPDATE-QUALIFICATION.md وworker.sh | ينقص تمرين المشغّل على مضيف Debian مستقل<br>سابقًا في 24.0.1 — اختبارات جاهزية وأقفال وتحقق من المساحة. لا تشغيل بوحدة systemd. | J، K، Debian ومفتاح الناشر | preflight disk, runtime, permissions, service and database compatibility. |
| L06 النسخ الاحتياطي | جزئي | تفريغ MariaDB وملفات عينة ومقارنة بعد الاستعادة | مسارات الخدمات الخارجية والاحتفاظ | J، K، Debian ومفتاح الناشر | verified backups of database, assets, configuration and required state. |
| L07 الاستعادة | جزئي | 150 جدولًا وملفان وملكية وأذونات | حجم إنتاج ممثل وكل أصول المضيف | J، K، Debian ومفتاح الناشر | tested restoration preserving relationships and ownership. |
| L08 تجهيز الإصدار | جزئي | PANEL-UPDATE-QUALIFICATION.md وworker.sh | ينقص تمرين المشغّل على مضيف Debian مستقل<br>سابقًا في 24.0.1 — بناء محلي واختبار صحة. لم يُبدّل مسار تطبيق قائم. | J، K، Debian ومفتاح الناشر | staged deployment and safe migration with health gates. |
| L09 التراجع | جزئي | نجاة قيد 745 بعد التراجع وتكراره مع بقاء اللقطة أقدم | انقطاع طاقة وكتاب متزامنون أثناء التبديل | J، K، Debian ومفتاح الناشر | automatic rollback with explicit schema compatibility; protect writes occurring during upgrade, never silently discard post-backup transactions. |
| L10 دورة Debian | متوقف | PANEL-UPDATE-QUALIFICATION.md وworker.sh | ينقص تمرين المشغّل على مضيف Debian مستقل<br>سابقًا في 24.0.1 — لا آلة افتراضية مؤهلة للنشر وإعادة الإقلاع والتراجع. | J، K، Debian ومفتاح الناشر | isolated Debian VM clean install, upgrade, reboot, real panel API request, failure and rollback scenarios using representative data. |
| L11 سيناريوهات القبول | متوقف | PANEL-UPDATE-QUALIFICATION.md وworker.sh | ينقص تمرين المشغّل على مضيف Debian مستقل<br>سابقًا في 24.0.1 — تتطلب مضيفين مخصصين وتأهيل المصدر الرسمي. خارج نطاق العمل المحلي. | J، K، Debian ومفتاح الناشر | qualify independent-full/current-host and canonical-main scenarios according to existing repository gates; historical evidence is not current acceptance. |
| L12 اعتماد الخادم | متوقف | بيان غير موقّع مع labAccepted=false | القبول الكامل والتوقيع خارج هذه التجربة | J، K، Debian ومفتاح الناشر | produce server-approved evidence only after all mandatory gates, including actual canonical source verification, succeed. Provide one documented install command for a clean host and panel-based subsequent upgrades; never run destructive reinstall on production without explicit approval. |
