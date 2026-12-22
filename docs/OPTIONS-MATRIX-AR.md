# صفحات الويب وخيارات القوائم وطلبات البيانات

## جرد 22 ديسمبر 2026 · 9039326

وُجد 161 ملف صفحة تحت `frontend/src/app` بما فيها الصفحة الجذرية. [النطاق ومالك كل قدرة](../MASTER-DEVELOPMENT-PLAN.md) · [سجل القبول](../TEST-RESULTS.md#capability-acceptance). هذه نقاط بدء للقراءة، ولا تعني توافر خيارات جديدة.

| القدرات | المسار الحالي | الفرق المراد قياسه |
|---|---|---|
| C01 وC03 وC05 | `/admin/antennas` و`/admin/network/health` و`/admin/tickets` | فصل العطل عن فقد المراقبة، وتتبع المشتركين المصرّح بهم من التنبيه إلى تعافي الخدمة. |
| C02 وC07 | `/admin/network/unified-map` و`/admin/network/inventory` و`/admin/network/starlink` | إعادة اتصال وخريطة مقيّدة ومقارنة تاريخية مع حفظ الهوية. |
| C04 وC06 | `/admin/laporan` و`/admin/keuangan/pengeluaran` | فصل مصدر البيع عن التحصيل، ومطابقة التوزيع مع ميزان الفترات المغلقة. |
| C08 وC09 | `/admin/network/health` و`/admin/system` | شاشة قراءة منقّحة تحتاج هوية مستقلة. إظهار الحالة الفعلية لكل مكوّن عند تعذر المشرف. |
| C10 | `/admin/hotspot/voucher` و`/admin/hotspot/template` و`/admin/pppoe/users` | قياس زمن الإصدار والطباعة والبحث ومقارنة المرشحات والتركيز قبل التعديل وبعده. |

## فهرس التدقيق السابق

20 ديسمبر 2026 · [النسخة المفحوصة 970f453](https://github.com/salehbinamrat/Hadramout-RadiusPlus/tree/970f4535297cb9b0158792abeb4bdf4e58328e89) · [خطة التطوير](DEVELOPMENT-ROADMAP-AR.md)

### جلسات الموزع · 21 ديسمبر 2026

بعد [تحديث قراءة الجلسات](SYSTEM-DEVELOPMENT-EVIDENCE-AR.md#agent-sessions) تستخدم الصفحة طلب POST واحدًا للبحث والتصفح والإجماليات. سجّل الجرد الآلي الحالي 161 صفحة و1,284 موضع نقر و751 تغييرًا و48 إرسالًا ضمن ملفات الصفحات. تبقى جداول المجاميع التاريخية أدناه مرتبطة بقياسها السابق.

### تحديث المرحلة 01 · [الطلب 22](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22)

أظهر فحص `33880839` وجود 160 ملف صفحة في الواجهة. أُعيد إنتاج أخطاء الروابط الثلاثة في [سجل المشكلات](../ISSUES-REGISTER.md). بدأ الإصلاح بالخلل المالي ذي الأثر القابل للتكرار. يحفظ [نموذج شحن المشترك](../frontend/src/app/customer/topup-request/page.tsx) معرّف المحاولة عند انقطاع الرد، ويعرض القرار السابق عند التكرار ويمنع الإرسال بعد تبديل الحساب. انظر [نتائج الهاتف والحاسوب](../TEST-RESULTS.md).

عولجت الوجهات الثلاث في الدفعة التالية من الطلب نفسه. يفتح [زر الفاتورة](../frontend/src/app/admin/pppoe/users/%5Bid%5D/SubscriberInvoiceDialog.tsx) نافذة مقيّدة بالمشترك، ويظهر زر التأكيد بعد مطابقة المعاينة. أزيلت وجهة ONT غير المتوفرة من قائمة المحصّل. يستخدم دليل الراوترات [حالة FreeRADIUS](../frontend/src/app/admin/freeradius/status/page.tsx) مع `settings.view`، ويحتاج التحكم أيضًا إلى `settings.edit`. تصف الجداول التاريخية أدناه الحالة وقت الجرد السابق.

في الدفعة الثالثة فُصلت ذاكرة قائمة المشتركين والاستطلاع والتفاصيل والفواتير حسب الحساب والجلسة. تُلغى اختيارات القائمة عند الانتقال إلى حساب أو دور آخر. تعرض التفاصيل حالة الاتصال المباشر عند غياب سجل المحاسبة. يظهر سبب حجب سجل المصادقة عن الدور المقيّد ويميّز [مؤشر حالة الراوتر](../frontend/src/components/network/RadiusConnectionStatusPanel.tsx) الفحص الذي لم يُنفذ عن الاتصال المثبت. راجع [حدود الوصول والاستجابات](API-MATRIX-AR.md).

#### استكمال التدقيق

يظهر اختيار الفرع للأدوار المقيّدة في إدارة الموظفين. يميّز النموذج بين الصلاحيات الموروثة والمخصّصة ولا يقبل محو الاختيار عمدًا ثم توريث الدور. توحّد ظهور أدوات المناطق في تطبيق الإدارة والويب، وتقتصر التغييرات على المدير العام. راجع [اختبارات المناطق](../frontend/scripts/area-access-browser.mjs) و[الموظفين](../frontend/scripts/management-email-browser.mjs) و[المراجعة اليدوية للأوامر](../frontend/scripts/deferred-tasks-browser.mjs).

#### الدفعة الرابعة · البيانات التي يطلبها كل زر

- تفاصيل المشترك تعرض بيانات الخدمة ضمن الصلاحية. يطلب زرا [الإظهار والنسخ](../frontend/src/app/admin/pppoe/users/%5Bid%5D/SubscriberPassword.tsx) كلمة المرور كلٌّ على حدة بعد التحقق من المدير العام. تختفي من الشاشة بعد 15 ثانية أو فقدان التركيز أو الطباعة. تبقى النسخة في حافظة الجهاز عند اختيار النسخ. يتيح [تطبيق الإدارة](../mobile/admin_app/lib/features/pppoe/subscriber_password.dart) العرض لمدة 20 ثانية دون زر نسخ.
- يطلب [نموذج التعديل](../frontend/src/components/UserDetailModal.tsx) الوثائق عند فتحه ويتجاهل ردًا قديمًا لمشترك مختلف. لا يمسح الحفظ الجزئي كلمة المرور أو الصور التي لم تُرسل.
- تستخدم [إدارة المجموعة](../mobile/admin_app/lib/features/pppoe/pppoe_bulk.dart) كلمة تأكيد مخفية وقائمة المعرّفات حتى عند تحديد مشترك واحد. يبقى الحذف الفردي منفصلًا. تعتمد أزرار الصيانة العامة على صلاحية المدير العام ويعيد الخادم التحقق.
- في اعتماد تسجيل جديد دون كلمة محددة يولّد الخادم كلمة مستقلة عن اسم المستخدم. لا تظهر في نافذة النجاح. لم تُغيّر كلمات الحسابات القديمة. [مسارات الرفع](PHASE-01-MOBILE-FORMS-AR.md) و[الوصول حسب العملية](API-MATRIX-AR.md).

### ملاحظات الفهرس التاريخي

تعرض [5C.2](PHASE-05C2-AR.md) سجل الصحون في الويب وتطبيق الإدارة وتفصل فحص المنفذ عن التشخيص وتتيح استئناف تحميل صفحات الخريطة.

أُضيفت [شاشة جرد الشبكة](../frontend/src/app/admin/network/inventory/page.tsx) ضمن الشبكات في [5C.1](PHASE-05C1-AR.md) مع البحث وربط الجهاز وتسجيل القراءة اليدوية حسب الصلاحية. تفتح نافذة التشخيص من قائمة الراوترات مباشرة.

**سجّل الفحص السابق ثلاثة روابط معطّلة** تخصّ إنشاء الفاتورة من تفاصيل المشترك وإزالة جهاز المشترك من قائمة المحصّل والوصول إلى حالة FreeRADIUS. تشير هذه الخيارات الثلاثة إلى مسارات لا صفحة لها في النسخة المفحوصة. يرد أدناه حصر منفصل لروابط الدليل.

يضم الويب **159 صفحة**، منها 100 في الإدارة. عرّفت قوائم البوابات الخمس **99 وجهة**، تطابق 98 منها صفحات موجودة. بعد جمع تبويبات واتساب الخمسة في صفحة واحدة تصبح هذه الوجهات المطابقة 94 صفحة. ولشؤون الموظفين سبعة روابط فرعية إضافية تطابق سبع صفحات. هذه مطابقة للمصدر، ويحتاج نجاح التفاعل وصحة البيانات إلى اختبار كل دور على حدة.

## كيف تقرأ الجداول

- يفتح رابط المسار ملف الصفحة. سمّينا كل خيار كما ورد في القائمة العربية. تعني الشرطة أن الصفحة لا تملك مدخلًا مستقلًا في القوائم المحصورة. قد يصل إليها المستخدم عبر زر أو رابط أو تحويل.
- تمثّل أعمدة النقر والتغيير والإرسال عدد مواضع ربط `onClick` و`onChange` و`onSubmit` في JSX. قد يولّد موضع واحد أزرارًا عديدة عند عرض الصفوف، وقد يتوقف ظهوره على حالة أو صلاحية.
- يتبع عدّ الطلبات [اختبار مسارات الويب](../frontend/scripts/web-api-surface.test.mjs). المباشر موضع أمكن قراءة مساره ابتداءً من `/api/`، وغير المباشر موضع يستقبل عنوانه من متغيّر أو دالة أخرى. يشمل العدّ القراءة والكتابة. يعرض الفهرس في نهاية الصفحة الأفعال والمسارات.
- حسبنا الموضع في ملفه مرة واحدة. مثال ذلك أن [صفحة المناطق](../frontend/src/app/admin/pppoe/areas/page.tsx#L53) تستدعي `pppoeApi.listAreas`، ويقع طلب البيانات في [مكتبة المشتركين](../frontend/src/lib/api/pppoe.ts). لذلك قد يظهر صفر في صفحة نشطة. استبعدنا ملفات القصص والاختبارات من عدّ أحداث الواجهة.

## توزيع الصفحات والطلبات حسب القسم

| القسم | الصفحات | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---:|---:|---:|---:|---:|---:|
| المشتركون والتسجيل والإحالات | 16 | 202 | 139 | 5 | 45 | 7 |
| الهوتسبوت والكروت والوكلاء | 8 | 131 | 71 | 4 | 41 | 9 |
| الحسابات والتحصيل والتقارير | 12 | 133 | 71 | 9 | 33 | 14 |
| الشبكة والجلسات وFreeRADIUS | 19 | 198 | 99 | 5 | 77 | 16 |
| التنبيهات والتواصل والدعم | 17 | 101 | 93 | 4 | 54 | 3 |
| شؤون الموظفين | 7 | 52 | 39 | 0 | 19 | 3 |
| الإدارة والتهيئة والتحديث | 21 | 130 | 81 | 7 | 85 | 2 |
| بوابة المشترك | 17 | 123 | 42 | 4 | 60 | 0 |
| بوابة الوكيل | 5 | 34 | 29 | 2 | 19 | 0 |
| بوابة المحصّل | 9 | 64 | 18 | 1 | 19 | 0 |
| بوابة الفني | 11 | 51 | 41 | 2 | 22 | 0 |
| الصفحات العامة والدفع | 17 | 32 | 25 | 4 | 27 | 3 |
| **ملفات الصفحات** | 159 | 1251 | 748 | 47 | 501 | 57 |
| مكوّنات وتخطيطات ومكتبات خارج ملفات الصفحات | — | 274 | 142 | 4 | 171 | 31 |
| **الويب كاملًا** | 159 | 1525 | 890 | 51 | 672 | 88 |

من مواضع الاستدعاء المباشر البالغ عددها 501 في الصفحات، يستخدم 257 منها `GET`، و161 منها `POST`، و34 منها `PUT`، و32 منها `DELETE`، و15 منها `PATCH`. يختار موضعان بين `PUT` و`POST` بحسب العملية. لا تمثّل هذه الأعداد حجم حركة الشبكة أو عدد الوظائف المختبرة.

## الوجهات التي تحتاج تصحيحًا

استخرجنا مسارات داخلية في 550 موضعًا من خصائص الروابط وتعريفات الأدلة واستدعاءات التنقل وتعيينات الموقع. وجدنا في 44 موضعًا روابط تشير إلى 28 وجهة بلا صفحة. أسقطنا معلمات الاستعلام عند مطابقة الصفحة، وطابقنا المقاطع المتغيّرة مع مجلدات مثل `[id]`، وحذفنا أسماء مجموعات التوجيه مثل `(portal)`. راجعنا [إعدادات التوجيه](../frontend/next.config.ts#L37) و[وسيط الويب](../frontend/src/proxy.ts) ولم نجد تحويلات لهذه الوجهات. الحصر هنا لروابط المصدر في الويب، ويستبعد الروابط التي ترسلها خدمات الخادم أو تبنيها البيانات بالكامل.

### ثلاثة خيارات مباشرة

| الموضع | الوجهة الحالية | اختبار القبول المقترح |
|---|---|---|
| [إنشاء فاتورة من تفاصيل المشترك](../frontend/src/app/admin/pppoe/users/%5Bid%5D/page.tsx#L447) | `/admin/invoices/create?userId=[id]` | يفتح الحوار الموجود في صفحة الفواتير لمشترك واحد مطابق. لا يرسل شيئًا قبل التأكيد ولا يتحول إلى جميع المشتركين. |
| [إزالة ONT في بوابة المحصّل](../frontend/src/app/collector/CollectorPortalLayout.tsx#L56) | `/collector/ont` | يُخفى المدخل عند تعطيل الخدمة. عند تفعيلها تفتح صفحة المهام من قائمة الهاتف والحاسوب. |
| [مساعدة الراوترات](../frontend/src/app/admin/network/routers/page.tsx#L560) | `/admin/freeradius` | يفتح الرابط [صفحة الحالة](../frontend/src/app/admin/freeradius/status/page.tsx) على `/admin/freeradius/status`. |

### مركز الأدلة

تشير 41 إحالة في [بيانات الدليل](../frontend/src/lib/guides/admin-guides.ts) إلى 25 وجهة غير موجودة. يعرض [مركز الأدلة](../frontend/src/app/admin/panduan/page.tsx#L301) رابط الصفحة، وتضيف [بطاقة الدليل](../frontend/src/components/admin/PageGuide.tsx#L53) الروابط ذات الصلة. يُراجع كل موضوع مع حالة الميزة قبل استبدال الرابط أو إزالة الإحالة. ينبغي أن يشمل فحص الروابط التلقائي وجهة كل رابط، وأن يراجع كذلك [الاختبار الذي يثبّت القائمة القديمة](../frontend/scripts/check-hadramout-branding.mjs#L732).

| النطاق | الوجهة | عدد المواضع | الأسطر في بيانات الدليل |
|---|---|---:|---|
| إدارة المودم | `/admin/genieacs/auto-provision` | 1 | [858](../frontend/src/lib/guides/admin-guides.ts#L858) |
| إدارة المودم | `/admin/genieacs/config` | 1 | [850](../frontend/src/lib/guides/admin-guides.ts#L850) |
| إدارة المودم | `/admin/genieacs/devices` | 2 | [778](../frontend/src/lib/guides/admin-guides.ts#L778)، 880 |
| إدارة المودم | `/admin/genieacs/faults` | 1 | [842](../frontend/src/lib/guides/admin-guides.ts#L842) |
| إدارة المودم | `/admin/genieacs/guide` | 12 | [789](../frontend/src/lib/guides/admin-guides.ts#L789)، 798، 807، 815، 823، 831، 839، 847، 855، 863، 872، 875 |
| إدارة المودم | `/admin/genieacs/parameter-config` | 1 | [810](../frontend/src/lib/guides/admin-guides.ts#L810) |
| إدارة المودم | `/admin/genieacs/presets` | 1 | [818](../frontend/src/lib/guides/admin-guides.ts#L818) |
| إدارة المودم | `/admin/genieacs/provisions` | 1 | [834](../frontend/src/lib/guides/admin-guides.ts#L834) |
| إدارة المودم | `/admin/genieacs/settings` | 2 | [788](../frontend/src/lib/guides/admin-guides.ts#L788)، 866 |
| إدارة المودم | `/admin/genieacs/tasks` | 1 | [793](../frontend/src/lib/guides/admin-guides.ts#L793) |
| إدارة المودم | `/admin/genieacs/virtual-parameters` | 1 | [801](../frontend/src/lib/guides/admin-guides.ts#L801) |
| إدارة المودم | `/admin/genieacs/vp-scripts` | 1 | [826](../frontend/src/lib/guides/admin-guides.ts#L826) |
| شبكة الألياف والخرائط | `/admin/network/diagrams` | 1 | [990](../frontend/src/lib/guides/admin-guides.ts#L990) |
| شبكة الألياف والخرائط | `/admin/network/fiber-cables` | 1 | [1035](../frontend/src/lib/guides/admin-guides.ts#L1035) |
| شبكة الألياف والخرائط | `/admin/network/fiber-cores` | 1 | [1043](../frontend/src/lib/guides/admin-guides.ts#L1043) |
| شبكة الألياف والخرائط | `/admin/network/fiber-joint-closures` | 1 | [1057](../frontend/src/lib/guides/admin-guides.ts#L1057) |
| شبكة الألياف والخرائط | `/admin/network/infrastruktur` | 1 | [983](../frontend/src/lib/guides/admin-guides.ts#L983) |
| شبكة الألياف والخرائط | `/admin/network/odcs` | 1 | [1004](../frontend/src/lib/guides/admin-guides.ts#L1004) |
| شبكة الألياف والخرائط | `/admin/network/odps` | 1 | [1015](../frontend/src/lib/guides/admin-guides.ts#L1015) |
| شبكة الألياف والخرائط | `/admin/network/splice-points` | 1 | [1050](../frontend/src/lib/guides/admin-guides.ts#L1050) |
| شبكة الألياف والخرائط | `/admin/network/trace` | 1 | [997](../frontend/src/lib/guides/admin-guides.ts#L997) |
| مراقبة OLT | `/admin/network/olts` | 1 | [722](../frontend/src/lib/guides/admin-guides.ts#L722) |
| مراقبة OLT | `/admin/olt/alerts` | 1 | [765](../frontend/src/lib/guides/admin-guides.ts#L765) |
| مراقبة OLT | `/admin/olt/monitoring` | 4 | [744](../frontend/src/lib/guides/admin-guides.ts#L744)، 747، 775، 1582 |
| مهام إزالة ONT | `/admin/ont-removal-tasks` | 1 | [439](../frontend/src/lib/guides/admin-guides.ts#L439) |

## تعريف القوائم

يضم كل صف في جداول الصفحات اسم الخيار الأساسي المقابل لمساره، مع تمييز الخيارات الفرعية والمخفية. لا نعُدّ الرابط المكرّر في شريط الهاتف مرتين، ولا عنوان المجموعة الذي يوسّع عناصرها. يظهر الرابط المفقود للمحصّل في جدول التصحيح أعلاه.

| القائمة | وجهات مهيأة | وجهات لها صفحة | صفحات متميزة |
|---|---:|---:|---:|
| [الإدارة](../frontend/src/app/admin/AdminClientLayout.tsx) | 73 | 73 | 69 |
| [الفني](../frontend/src/app/technician/TechnicianPortalLayout.tsx) | 4 | 4 | 4 |
| [المحصّل](../frontend/src/app/collector/CollectorPortalLayout.tsx) | 8 | 7 | 7 |
| [الوكيل](../frontend/src/app/agent/AgentLayoutClient.tsx) | 4 | 4 | 4 |
| [المشترك](../frontend/src/app/customer/CustomerClientLayout.tsx) | 10 | 10 | 10 |
| [شؤون الموظفين · فرعية](../frontend/src/app/admin/kepegawaian/layout.tsx) | 7 | 7 | 7 |

تُقيّد الصلاحيات ظهور عناصر الإدارة. [قوالب العزل](../frontend/src/app/admin/AdminClientLayout.tsx#L347) مخفية من الشريط الجانبي، وتدخل ضمن خيارات البحث لمن لديه الصلاحية. ويتوقف ظهور [WiFi للمشترك](../frontend/src/app/customer/CustomerClientLayout.tsx#L342) على توافر خدمة الجهاز.

تفتح وجهات واتساب التالية صفحة إعدادات واحدة. عُدَّت أحداث كل تبويب وطلباته في ملف المحتوى الذي تحمّله الصفحة.

| الخيار | الرابط المهيأ | ملف المحتوى |
|---|---|---|
| مزودو الخدمة | `/admin/settings/whatsapp?tab=providers` | [`/admin/whatsapp/providers`](../frontend/src/app/admin/whatsapp/providers/page.tsx) |
| القوالب | `/admin/settings/whatsapp?tab=templates` | [`/admin/whatsapp/templates`](../frontend/src/app/admin/whatsapp/templates/page.tsx) |
| الإشعارات | `/admin/settings/whatsapp?tab=notifications` | [`/admin/whatsapp/notifications`](../frontend/src/app/admin/whatsapp/notifications/page.tsx) |
| إرسال | `/admin/settings/whatsapp?tab=send` | [`/admin/whatsapp/send`](../frontend/src/app/admin/whatsapp/send/page.tsx) |
| السجل | `/admin/settings/whatsapp?tab=history` | [`/admin/whatsapp/history`](../frontend/src/app/admin/whatsapp/history/page.tsx) |

### التحويلات وإعادة استخدام الصفحات

| المدخل | المقصد | النوع |
|---|---|---|
| [`/`](../frontend/src/app/page.tsx) | [`/customer`](../frontend/src/app/customer/page.tsx) | تحويل من الخادم |
| [`/login`](../frontend/src/app/login/page.tsx) | [`/customer/login`](../frontend/src/app/customer/login/page.tsx) | تحويل من الخادم |
| [`/collector`](../frontend/src/app/collector/page.tsx) | [`/collector/login`](../frontend/src/app/collector/login/page.tsx) | تحويل من الخادم |
| [`/technician`](../frontend/src/app/technician/page.tsx) | [`/technician/login`](../frontend/src/app/technician/login/page.tsx) | تحويل من الخادم |
| [`/admin/network/map`](../frontend/src/app/admin/network/map/page.tsx) | [`/admin/network/unified-map`](../frontend/src/app/admin/network/unified-map/page.tsx) | تحويل من الخادم |
| [`/admin/pppoe/customers`](../frontend/src/app/admin/pppoe/customers/page.tsx) | [`/admin/pppoe/users`](../frontend/src/app/admin/pppoe/users/page.tsx) | تحويل من الخادم |
| [`/payment/cancel`](../frontend/src/app/payment/cancel/page.tsx) | [`/payment/failed`](../frontend/src/app/payment/failed/page.tsx) | تحويل مع بيانات العملية |
| [`/payment/failure`](../frontend/src/app/payment/failure/page.tsx) | [`/payment/failed`](../frontend/src/app/payment/failed/page.tsx) | تحويل مع بيانات العملية |
| [`/admin/whatsapp`](../frontend/src/app/admin/whatsapp/page.tsx) | [`/admin/settings/whatsapp`](../frontend/src/app/admin/settings/whatsapp/page.tsx) | تحويل في المتصفح |
| [`/admin/notifications/push`](../frontend/src/app/admin/notifications/push/page.tsx) | [`/admin/push-notifications`](../frontend/src/app/admin/push-notifications/page.tsx) | إعادة تصدير المكوّن |

## جرد الصفحات

الصفحات مرتبة حسب العمل، ثم حسب المسار داخل القسم. تُحسب صفحة التحويل مرة، ويُنسب تنفيذ الصفحة المستهدفة إلى ملفها الأصلي.

### المشتركون والتسجيل والإحالات · 16

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/admin/isolated-users`](../frontend/src/app/admin/isolated-users/page.tsx) | — | 6 | 1 | 0 | 1 | 0 |
| [`/admin/pppoe/addons`](../frontend/src/app/admin/pppoe/addons/page.tsx) | الخدمات الإضافية | 11 | 4 | 0 | 3 | 1 |
| [`/admin/pppoe/approvals`](../frontend/src/app/admin/pppoe/approvals/page.tsx) | موافقات الفنيين | 7 | 1 | 0 | 3 | 0 |
| [`/admin/pppoe/areas`](../frontend/src/app/admin/pppoe/areas/page.tsx) | إدارة المناطق | 9 | 4 | 1 | 0 | 0 |
| [`/admin/pppoe/customers`](../frontend/src/app/admin/pppoe/customers/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/admin/pppoe/installers`](../frontend/src/app/admin/pppoe/installers/page.tsx) | فنيّو التركيب | 6 | 3 | 1 | 1 | 0 |
| [`/admin/pppoe/profiles`](../frontend/src/app/admin/pppoe/profiles/page.tsx) | باقات الخدمة | 29 | 29 | 1 | 4 | 0 |
| [`/admin/pppoe/registrations`](../frontend/src/app/admin/pppoe/registrations/page.tsx) | التسجيل الإلكتروني | 15 | 14 | 0 | 7 | 0 |
| [`/admin/pppoe/stopped`](../frontend/src/app/admin/pppoe/stopped/page.tsx) | المشتركون المتوقفون | 14 | 6 | 0 | 3 | 0 |
| [`/admin/pppoe/users`](../frontend/src/app/admin/pppoe/users/page.tsx) | بيانات المشتركين | 65 | 34 | 0 | 9 | 3 |
| [`/admin/pppoe/users/[id]`](../frontend/src/app/admin/pppoe/users/%5Bid%5D/page.tsx) | — | 9 | 0 | 0 | 5 | 0 |
| [`/admin/pppoe/users/[id]/balance`](../frontend/src/app/admin/pppoe/users/%5Bid%5D/balance/page.tsx) | — | 5 | 4 | 1 | 3 | 0 |
| [`/admin/pppoe/users/new`](../frontend/src/app/admin/pppoe/users/new/page.tsx) | — | 13 | 33 | 1 | 0 | 3 |
| [`/admin/referrals`](../frontend/src/app/admin/referrals/page.tsx) | قائمة الإحالات | 4 | 2 | 0 | 2 | 0 |
| [`/admin/settings/referral`](../frontend/src/app/admin/settings/referral/page.tsx) | إعدادات الإحالات | 1 | 3 | 0 | 2 | 0 |
| [`/admin/suspend-requests`](../frontend/src/app/admin/suspend-requests/page.tsx) | طلبات التعليق | 8 | 1 | 0 | 2 | 0 |

### الهوتسبوت والكروت والوكلاء · 8

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/admin/hotspot/agent`](../frontend/src/app/admin/hotspot/agent/page.tsx) | قائمة الموزعين | 28 | 11 | 1 | 8 | 1 |
| [`/admin/hotspot/agent-report`](../frontend/src/app/admin/hotspot/agent-report/page.tsx) | تقارير الموزعين | 6 | 1 | 0 | 1 | 0 |
| [`/admin/hotspot/agent/deposits`](../frontend/src/app/admin/hotspot/agent/deposits/page.tsx) | إيداعات الموزعين | 6 | 0 | 0 | 2 | 0 |
| [`/admin/hotspot/evoucher`](../frontend/src/app/admin/hotspot/evoucher/page.tsx) | الكروت الإلكترونية | 6 | 5 | 0 | 4 | 0 |
| [`/admin/hotspot/profile`](../frontend/src/app/admin/hotspot/profile/page.tsx) | باقات Hotspot | 14 | 27 | 1 | 5 | 1 |
| [`/admin/hotspot/rekap-voucher`](../frontend/src/app/admin/hotspot/rekap-voucher/page.tsx) | ملخص الكروت | 18 | 3 | 0 | 2 | 1 |
| [`/admin/hotspot/template`](../frontend/src/app/admin/hotspot/template/page.tsx) | قوالب الكروت | 17 | 7 | 1 | 7 | 1 |
| [`/admin/hotspot/voucher`](../frontend/src/app/admin/hotspot/voucher/page.tsx) | كروت الإنترنت | 36 | 17 | 1 | 12 | 5 |

### الحسابات والتحصيل والتقارير · 12

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/admin/collector-settlements`](../frontend/src/app/admin/collector-settlements/page.tsx) | إيداعات المحصلين | 14 | 11 | 0 | 4 | 0 |
| [`/admin/invoices`](../frontend/src/app/admin/invoices/page.tsx) | الفواتير | 32 | 13 | 1 | 6 | 2 |
| [`/admin/invoices/import`](../frontend/src/app/admin/invoices/import/page.tsx) | — | 5 | 1 | 0 | 0 | 1 |
| [`/admin/keuangan`](../frontend/src/app/admin/keuangan/page.tsx) | سجل المعاملات | 15 | 17 | 2 | 7 | 4 |
| [`/admin/keuangan/kewajiban`](../frontend/src/app/admin/keuangan/kewajiban/page.tsx) | الالتزامات التنظيمية BHP وUSO | 8 | 10 | 3 | 0 | 4 |
| [`/admin/keuangan/pengeluaran`](../frontend/src/app/admin/keuangan/pengeluaran/page.tsx) | المصروفات التشغيلية | 13 | 8 | 2 | 3 | 3 |
| [`/admin/laporan`](../frontend/src/app/admin/laporan/page.tsx) | تصدير البيانات | 6 | 4 | 0 | 1 | 0 |
| [`/admin/manual-payments`](../frontend/src/app/admin/manual-payments/page.tsx) | المدفوعات اليدوية | 14 | 2 | 0 | 3 | 0 |
| [`/admin/payment-gateway`](../frontend/src/app/admin/payment-gateway/page.tsx) | بوابات الدفع | 1 | 0 | 0 | 1 | 0 |
| [`/admin/payment-proofs`](../frontend/src/app/admin/payment-proofs/page.tsx) | التحقق من إثباتات التحويل | 13 | 2 | 0 | 2 | 0 |
| [`/admin/payment/bank-accounts`](../frontend/src/app/admin/payment/bank-accounts/page.tsx) | الحسابات المصرفية | 3 | 3 | 1 | 3 | 0 |
| [`/admin/topup-requests`](../frontend/src/app/admin/topup-requests/page.tsx) | طلبات شحن الرصيد | 9 | 0 | 0 | 3 | 0 |

### الشبكة والجلسات وFreeRADIUS · 20

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/admin/antennas`](../frontend/src/app/admin/antennas/page.tsx) | إدارة الأنتينات · المختبر | 8 | 0 | 1 | 2 | 0 |
| [`/admin/freeradius/auth-log`](../frontend/src/app/admin/freeradius/auth-log/page.tsx) | سجل المصادقة | 2 | 2 | 0 | 1 | 0 |
| [`/admin/freeradius/backup`](../frontend/src/app/admin/freeradius/backup/page.tsx) | نسخ واستعادة FreeRADIUS | 6 | 1 | 0 | 5 | 0 |
| [`/admin/freeradius/config`](../frontend/src/app/admin/freeradius/config/page.tsx) | التهيئة | 4 | 1 | 0 | 4 | 0 |
| [`/admin/freeradius/logs`](../frontend/src/app/admin/freeradius/logs/page.tsx) | السجلات المباشرة | 3 | 1 | 0 | 1 | 0 |
| [`/admin/freeradius/radcheck`](../frontend/src/app/admin/freeradius/radcheck/page.tsx) | RadCheck | 6 | 5 | 0 | 3 | 0 |
| [`/admin/freeradius/radtest`](../frontend/src/app/admin/freeradius/radtest/page.tsx) | RadTest | 3 | 5 | 0 | 1 | 0 |
| [`/admin/freeradius/status`](../frontend/src/app/admin/freeradius/status/page.tsx) | الحالة ومدة التشغيل | 7 | 0 | 0 | 3 | 0 |
| [`/admin/ippool`](../frontend/src/app/admin/ippool/page.tsx) | مجموعة عناوين IP | 13 | 9 | 0 | 0 | 9 |
| [`/admin/network/customers`](../frontend/src/app/admin/network/customers/page.tsx) | — | 10 | 4 | 1 | 5 | 0 |
| [`/admin/network/health`](../frontend/src/app/admin/network/health/page.tsx) | التأثير وجودة البيانات | 2 | 0 | 0 | 2 | 0 |
| [`/admin/network/map`](../frontend/src/app/admin/network/map/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/admin/network/routers`](../frontend/src/app/admin/network/routers/page.tsx) | الراوترات / NAS | 23 | 11 | 1 | 9 | 0 |
| [`/admin/network/starlink`](../frontend/src/app/admin/network/starlink/page.tsx) | إدارة أجهزة ستارلينك | 9 | 2 | 1 | 0 | 3 |
| [`/admin/network/unified-map`](../frontend/src/app/admin/network/unified-map/page.tsx) | خريطة الشبكة | 7 | 1 | 0 | 3 | 0 |
| [`/admin/network/vpn-client`](../frontend/src/app/admin/network/vpn-client/page.tsx) | عميل VPN | 29 | 17 | 1 | 16 | 0 |
| [`/admin/network/vpn-server`](../frontend/src/app/admin/network/vpn-server/page.tsx) | خادم VPN | 56 | 21 | 1 | 16 | 1 |
| [`/admin/sessions`](../frontend/src/app/admin/sessions/page.tsx) | — | 13 | 9 | 0 | 4 | 2 |
| [`/admin/sessions/hotspot`](../frontend/src/app/admin/sessions/hotspot/page.tsx) | جلسات Hotspot النشطة | 3 | 5 | 0 | 2 | 0 |
| [`/admin/sessions/pppoe`](../frontend/src/app/admin/sessions/pppoe/page.tsx) | جلسات PPPoE المتصلة | 2 | 5 | 0 | 2 | 1 |

### التنبيهات والتواصل والدعم · 17

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/admin/notifications`](../frontend/src/app/admin/notifications/page.tsx) | الإشعارات | 8 | 2 | 0 | 6 | 0 |
| [`/admin/notifications/push`](../frontend/src/app/admin/notifications/push/page.tsx) | الإشعارات الفورية | 0 | 0 | 0 | 0 | 0 |
| [`/admin/push-notifications`](../frontend/src/app/admin/push-notifications/page.tsx) | — | 6 | 3 | 0 | 4 | 0 |
| [`/admin/settings/email`](../frontend/src/app/admin/settings/email/page.tsx) | البريد الإلكتروني | 21 | 17 | 0 | 6 | 0 |
| [`/admin/settings/telegram`](../frontend/src/app/admin/settings/telegram/page.tsx) | نسخ احتياطي تلقائي عبر Telegram | 4 | 8 | 0 | 6 | 0 |
| [`/admin/settings/telegram-bot`](../frontend/src/app/admin/settings/telegram-bot/page.tsx) | بوت Telegram ثنائي الاتجاه | 9 | 6 | 0 | 4 | 0 |
| [`/admin/settings/whatsapp`](../frontend/src/app/admin/settings/whatsapp/page.tsx) | خمسة تبويبات | 1 | 0 | 0 | 0 | 0 |
| [`/admin/tickets`](../frontend/src/app/admin/tickets/page.tsx) | — | 15 | 21 | 0 | 6 | 0 |
| [`/admin/tickets/[id]`](../frontend/src/app/admin/tickets/%5Bid%5D/page.tsx) | — | 0 | 3 | 1 | 5 | 0 |
| [`/admin/tickets/categories`](../frontend/src/app/admin/tickets/categories/page.tsx) | — | 5 | 3 | 1 | 2 | 1 |
| [`/admin/tickets/system-categories`](../frontend/src/app/admin/tickets/system-categories/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/admin/whatsapp`](../frontend/src/app/admin/whatsapp/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/admin/whatsapp/history`](../frontend/src/app/admin/whatsapp/history/page.tsx) | — | 8 | 1 | 0 | 1 | 0 |
| [`/admin/whatsapp/notifications`](../frontend/src/app/admin/whatsapp/notifications/page.tsx) | — | 3 | 8 | 0 | 2 | 0 |
| [`/admin/whatsapp/providers`](../frontend/src/app/admin/whatsapp/providers/page.tsx) | — | 13 | 8 | 1 | 6 | 2 |
| [`/admin/whatsapp/send`](../frontend/src/app/admin/whatsapp/send/page.tsx) | — | 4 | 12 | 1 | 4 | 0 |
| [`/admin/whatsapp/templates`](../frontend/src/app/admin/whatsapp/templates/page.tsx) | — | 4 | 1 | 0 | 2 | 0 |

### شؤون الموظفين · 7

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/admin/kepegawaian/absensi`](../frontend/src/app/admin/kepegawaian/absensi/page.tsx) | فرعية · الحضور | 6 | 9 | 0 | 3 | 0 |
| [`/admin/kepegawaian/gaji`](../frontend/src/app/admin/kepegawaian/gaji/page.tsx) | فرعية · الرواتب | 20 | 6 | 0 | 5 | 1 |
| [`/admin/kepegawaian/karyawan`](../frontend/src/app/admin/kepegawaian/karyawan/page.tsx) | فرعية · الموظفون | 11 | 12 | 0 | 6 | 0 |
| [`/admin/kepegawaian/kasbon`](../frontend/src/app/admin/kepegawaian/kasbon/page.tsx) | فرعية · السلف | 11 | 8 | 0 | 2 | 1 |
| [`/admin/kepegawaian/laporan`](../frontend/src/app/admin/kepegawaian/laporan/page.tsx) | فرعية · التقارير | 1 | 2 | 0 | 1 | 0 |
| [`/admin/kepegawaian/pelacakan`](../frontend/src/app/admin/kepegawaian/pelacakan/page.tsx) | فرعية · التتبع | 2 | 2 | 0 | 2 | 1 |
| [`/admin/kepegawaian/shift`](../frontend/src/app/admin/kepegawaian/shift/page.tsx) | فرعية · الورديات والجداول | 1 | 0 | 0 | 0 | 0 |

### الإدارة والتهيئة والتحديث · 21

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/admin`](../frontend/src/app/admin/page.tsx) | لوحة التحكم | 7 | 1 | 0 | 6 | 0 |
| [`/admin/auth/two-factor`](../frontend/src/app/admin/auth/two-factor/page.tsx) | — | 1 | 1 | 1 | 1 | 0 |
| [`/admin/collectors`](../frontend/src/app/admin/collectors/page.tsx) | إدارة المحصلين | 11 | 8 | 0 | 7 | 0 |
| [`/admin/download-apk`](../frontend/src/app/admin/download-apk/page.tsx) | تنزيل تطبيقات Android | 11 | 6 | 0 | 13 | 0 |
| [`/admin/login`](../frontend/src/app/admin/login/page.tsx) | — | 2 | 3 | 2 | 2 | 0 |
| [`/admin/logs/activity`](../frontend/src/app/admin/logs/activity/page.tsx) | سجل النشاط | 2 | 2 | 0 | 1 | 0 |
| [`/admin/management`](../frontend/src/app/admin/management/page.tsx) | الإدارة والأدوار | 7 | 7 | 1 | 7 | 1 |
| [`/admin/panduan`](../frontend/src/app/admin/panduan/page.tsx) | مركز الأدلة | 0 | 1 | 0 | 0 | 0 |
| [`/admin/settings/cloudflare-tunnel`](../frontend/src/app/admin/settings/cloudflare-tunnel/page.tsx) | نفق Cloudflare | 11 | 4 | 0 | 2 | 0 |
| [`/admin/settings/company`](../frontend/src/app/admin/settings/company/page.tsx) | الشركة | 2 | 11 | 1 | 5 | 0 |
| [`/admin/settings/cron`](../frontend/src/app/admin/settings/cron/page.tsx) | المهام المجدولة | 16 | 3 | 0 | 6 | 0 |
| [`/admin/settings/database`](../frontend/src/app/admin/settings/database/page.tsx) | قاعدة البيانات | 13 | 1 | 0 | 6 | 0 |
| [`/admin/settings/footer`](../frontend/src/app/admin/settings/footer/page.tsx) | تذييل تسجيل الدخول | 0 | 1 | 1 | 3 | 0 |
| [`/admin/settings/isolation`](../frontend/src/app/admin/settings/isolation/page.tsx) | — | 3 | 12 | 0 | 4 | 0 |
| [`/admin/settings/isolation/mikrotik`](../frontend/src/app/admin/settings/isolation/mikrotik/page.tsx) | — | 4 | 0 | 0 | 1 | 0 |
| [`/admin/settings/isolation/templates`](../frontend/src/app/admin/settings/isolation/templates/page.tsx) | قوالب إشعارات العزل (مخفي) | 9 | 4 | 0 | 4 | 0 |
| [`/admin/settings/mobile-apps`](../frontend/src/app/admin/settings/mobile-apps/page.tsx) | تطبيقات الهاتف والربط بالخادم | 2 | 1 | 0 | 1 | 0 |
| [`/admin/settings/promo-banner`](../frontend/src/app/admin/settings/promo-banner/page.tsx) | لافتة العروض | 5 | 5 | 1 | 4 | 1 |
| [`/admin/settings/security`](../frontend/src/app/admin/settings/security/page.tsx) | الأمان | 12 | 3 | 0 | 4 | 0 |
| [`/admin/system`](../frontend/src/app/admin/system/page.tsx) | تحديث النظام | 1 | 0 | 0 | 1 | 0 |
| [`/admin/technicians`](../frontend/src/app/admin/technicians/page.tsx) | إدارة الفنيين | 11 | 7 | 0 | 7 | 0 |

### بوابة المشترك · 17

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/customer`](../frontend/src/app/customer/page.tsx) | الرئيسية | 19 | 6 | 0 | 8 | 0 |
| [`/customer/history`](../frontend/src/app/customer/history/page.tsx) | سجل المدفوعات | 29 | 5 | 0 | 6 | 0 |
| [`/customer/invoices`](../frontend/src/app/customer/invoices/page.tsx) | الفواتير | 13 | 4 | 0 | 4 | 0 |
| [`/customer/login`](../frontend/src/app/customer/login/page.tsx) | — | 5 | 4 | 2 | 4 | 0 |
| [`/customer/offline`](../frontend/src/app/customer/offline/page.tsx) | — | 2 | 0 | 0 | 0 | 0 |
| [`/customer/profile`](../frontend/src/app/customer/profile/page.tsx) | الحساب | 1 | 0 | 0 | 2 | 0 |
| [`/customer/referral`](../frontend/src/app/customer/referral/page.tsx) | دعوة الأصدقاء | 6 | 0 | 0 | 3 | 0 |
| [`/customer/renewal`](../frontend/src/app/customer/renewal/page.tsx) | تجديد الباقة | 16 | 4 | 0 | 7 | 0 |
| [`/customer/speedtest`](../frontend/src/app/customer/speedtest/page.tsx) | اختبار السرعة | 1 | 0 | 0 | 1 | 0 |
| [`/customer/suspend`](../frontend/src/app/customer/suspend/page.tsx) | إيقاف الاشتراك | 2 | 3 | 0 | 3 | 0 |
| [`/customer/tickets`](../frontend/src/app/customer/tickets/page.tsx) | الدعم | 2 | 0 | 0 | 1 | 0 |
| [`/customer/tickets/[id]`](../frontend/src/app/customer/tickets/%5Bid%5D/page.tsx) | — | 0 | 0 | 0 | 4 | 0 |
| [`/customer/tickets/create`](../frontend/src/app/customer/tickets/create/page.tsx) | — | 3 | 10 | 1 | 4 | 0 |
| [`/customer/topup-direct`](../frontend/src/app/customer/topup-direct/page.tsx) | — | 8 | 1 | 0 | 5 | 0 |
| [`/customer/topup-request`](../frontend/src/app/customer/topup-request/page.tsx) | — | 5 | 3 | 1 | 1 | 0 |
| [`/customer/upgrade`](../frontend/src/app/customer/upgrade/page.tsx) | — | 4 | 0 | 0 | 5 | 0 |
| [`/customer/wifi`](../frontend/src/app/customer/wifi/page.tsx) | WiFi (مشروط) | 7 | 2 | 0 | 2 | 0 |

### بوابة الوكيل · 5

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/agent`](../frontend/src/app/agent/page.tsx) | — | 2 | 2 | 2 | 3 | 0 |
| [`/agent/dashboard`](../frontend/src/app/agent/dashboard/page.tsx) | لوحة التحكم | 15 | 13 | 0 | 9 | 0 |
| [`/agent/sessions`](../frontend/src/app/agent/sessions/page.tsx) | الجلسات النشطة | 5 | 1 | 0 | 1 | 0 |
| [`/agent/tickets`](../frontend/src/app/agent/tickets/page.tsx) | المساعدة | 9 | 6 | 0 | 4 | 0 |
| [`/agent/vouchers`](../frontend/src/app/agent/vouchers/page.tsx) | مخزون الكروت | 7 | 7 | 0 | 2 | 0 |

### بوابة المحصّل · 9

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/collector`](../frontend/src/app/collector/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/collector/billing`](../frontend/src/app/collector/%28portal%29/billing/page.tsx) | الفواتير | 31 | 5 | 0 | 7 | 0 |
| [`/collector/customers`](../frontend/src/app/collector/%28portal%29/customers/page.tsx) | المشتركون | 8 | 3 | 0 | 2 | 0 |
| [`/collector/dashboard`](../frontend/src/app/collector/%28portal%29/dashboard/page.tsx) | الملخص | 3 | 1 | 0 | 1 | 0 |
| [`/collector/isolir`](../frontend/src/app/collector/%28portal%29/isolir/page.tsx) | المشتركون المعزولون | 12 | 3 | 0 | 2 | 0 |
| [`/collector/login`](../frontend/src/app/collector/login/page.tsx) | — | 1 | 2 | 1 | 2 | 0 |
| [`/collector/my-collections`](../frontend/src/app/collector/%28portal%29/my-collections/page.tsx) | تحصيلاتي | 0 | 0 | 0 | 1 | 0 |
| [`/collector/proofs`](../frontend/src/app/collector/%28portal%29/proofs/page.tsx) | إثباتات التحويل | 5 | 1 | 0 | 1 | 0 |
| [`/collector/settlements`](../frontend/src/app/collector/%28portal%29/settlements/page.tsx) | إيداعاتي | 4 | 3 | 0 | 3 | 0 |

### بوابة الفني · 11

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/technician`](../frontend/src/app/technician/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/technician/customers`](../frontend/src/app/technician/%28portal%29/customers/page.tsx) | — | 9 | 2 | 0 | 2 | 0 |
| [`/technician/dashboard`](../frontend/src/app/technician/%28portal%29/dashboard/page.tsx) | الرئيسية | 3 | 3 | 0 | 2 | 0 |
| [`/technician/isolated`](../frontend/src/app/technician/%28portal%29/isolated/page.tsx) | — | 6 | 1 | 0 | 1 | 0 |
| [`/technician/login`](../frontend/src/app/technician/login/page.tsx) | — | 0 | 2 | 1 | 2 | 0 |
| [`/technician/monitor`](../frontend/src/app/technician/%28portal%29/monitor/page.tsx) | — | 4 | 1 | 0 | 1 | 0 |
| [`/technician/offline`](../frontend/src/app/technician/%28portal%29/offline/page.tsx) | غير المتصلين بـ PPPoE | 5 | 1 | 0 | 1 | 0 |
| [`/technician/online`](../frontend/src/app/technician/%28portal%29/online/page.tsx) | متصلو PPPoE | 4 | 3 | 0 | 1 | 0 |
| [`/technician/profile`](../frontend/src/app/technician/%28portal%29/profile/page.tsx) | — | 4 | 6 | 0 | 3 | 0 |
| [`/technician/register`](../frontend/src/app/technician/%28portal%29/register/page.tsx) | إضافة مشترك | 6 | 19 | 1 | 4 | 0 |
| [`/technician/tickets`](../frontend/src/app/technician/%28portal%29/tickets/page.tsx) | — | 10 | 3 | 0 | 5 | 0 |

### الصفحات العامة والدفع · 17

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال | مباشر | غير مباشر |
|---|---|---:|---:|---:|---:|---:|
| [`/`](../frontend/src/app/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/daftar`](../frontend/src/app/daftar/page.tsx) | — | 4 | 9 | 1 | 5 | 0 |
| [`/docs/isolation`](../frontend/src/app/docs/isolation/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/evoucher`](../frontend/src/app/evoucher/page.tsx) | — | 1 | 6 | 1 | 3 | 0 |
| [`/evoucher/pay/[token]`](../frontend/src/app/evoucher/pay/%5Btoken%5D/page.tsx) | — | 3 | 0 | 0 | 2 | 0 |
| [`/isolated`](../frontend/src/app/isolated/page.tsx) | — | 6 | 0 | 0 | 3 | 0 |
| [`/login`](../frontend/src/app/login/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/offline`](../frontend/src/app/offline/page.tsx) | — | 1 | 0 | 0 | 0 | 0 |
| [`/pay-manual`](../frontend/src/app/pay-manual/page.tsx) | — | 1 | 5 | 1 | 3 | 0 |
| [`/pay-manual/[token]`](../frontend/src/app/pay-manual/%5Btoken%5D/page.tsx) | — | 2 | 5 | 1 | 3 | 1 |
| [`/pay/[token]`](../frontend/src/app/pay/%5Btoken%5D/page.tsx) | — | 3 | 0 | 0 | 3 | 0 |
| [`/pay/qris/[orderId]`](../frontend/src/app/pay/qris/%5BorderId%5D/page.tsx) | — | 2 | 0 | 0 | 1 | 0 |
| [`/payment/cancel`](../frontend/src/app/payment/cancel/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/payment/failed`](../frontend/src/app/payment/failed/page.tsx) | — | 2 | 0 | 0 | 1 | 1 |
| [`/payment/failure`](../frontend/src/app/payment/failure/page.tsx) | — | 0 | 0 | 0 | 0 | 0 |
| [`/payment/pending`](../frontend/src/app/payment/pending/page.tsx) | — | 3 | 0 | 0 | 0 | 1 |
| [`/payment/success`](../frontend/src/app/payment/success/page.tsx) | — | 4 | 0 | 0 | 3 | 0 |

## فهرس طلبات الصفحات

يفصّل الفهرس مواضع الاستدعاء داخل ملفات الصفحات فقط. يشير `:arg` إلى جزء متغيّر، وتظهر الأفعال المتعددة للمسار نفسه معًا. تُحذف معلمات الاستعلام وتُدمج التكرارات هنا، بينما يحتفظ الجرد أعلاه بعدد المواضع. تظهر أرقام الأسطر عندما يترك الفاحص تحديد العنوان للمراجعة اليدوية.

<details>
<summary>عرض المسارات وأرقام الأسطر حسب الصفحة</summary>

| الصفحة | الأفعال والمسارات المباشرة | أسطر غير المباشر |
|---|---|---|
| `/admin/isolated-users` | `GET /api/admin/isolated-users` | — |
| `/admin/pppoe/addons` | `GET /api/addon-types`<br>`PUT/DELETE /api/addon-types/:arg` | 58 |
| `/admin/pppoe/approvals` | `GET/POST /api/pppoe/approvals` | — |
| `/admin/pppoe/installers` | `GET /api/pppoe/installers` | — |
| `/admin/pppoe/profiles` | `GET /api/pppoe/profiles`<br>`GET/PUT /api/pppoe/profiles/sync-mikrotik`<br>`GET /api/admin/ippool` | — |
| `/admin/pppoe/registrations` | `GET /api/admin/registrations`<br>`GET /api/pppoe/areas`<br>`GET /api/pppoe/profiles/sync-mikrotik`<br>`POST /api/admin/registrations/:arg/approve`<br>`POST /api/admin/registrations/:arg/reject`<br>`POST /api/admin/registrations/:arg/mark-installed`<br>`DELETE /api/admin/registrations/:arg` | — |
| `/admin/pppoe/stopped` | `GET /api/pppoe/users`<br>`GET/POST /api/admin/pppoe/repair-auto-stop` | — |
| `/admin/pppoe/users` | `GET /api/pppoe/users`<br>`GET /api/pppoe/users/online-status`<br>`GET /api/pppoe/profiles`<br>`GET /api/network/routers`<br>`GET /api/pppoe/areas`<br>`GET /api/invoices/counts`<br>`GET /api/invoices/:arg/pdf`<br>`GET /api/pppoe/users/export` | 866، 881، 893 |
| `/admin/pppoe/users/[id]` | `GET /api/pppoe/users/:arg`<br>`GET /api/invoices`<br>`GET /api/pppoe/users/:arg/activity`<br>`PUT /api/pppoe/users/status`<br>`POST /api/pppoe/users/send-notification` | — |
| `/admin/pppoe/users/[id]/balance` | `GET/POST /api/admin/pppoe/users/:arg/deposit`<br>`PUT /api/pppoe/users/:arg` | — |
| `/admin/pppoe/users/new` | — | 94، 121، 135 |
| `/admin/referrals` | `GET /api/admin/referrals`<br>`POST /api/admin/referrals/:arg` | — |
| `/admin/settings/referral` | `GET/PUT /api/admin/referrals/config` | — |
| `/admin/suspend-requests` | `GET /api/admin/suspend-requests`<br>`PUT /api/admin/suspend-requests/:arg` | — |
| `/admin/hotspot/agent` | `GET/DELETE/PUT /api/hotspot/agents`<br>`GET /api/network/routers`<br>`POST /api/hotspot/agents/balance`<br>`GET /api/hotspot/agents/:arg/history` | 122 |
| `/admin/hotspot/agent-report` | `GET /api/hotspot/agent-report` | — |
| `/admin/hotspot/agent/deposits` | `GET/PATCH /api/admin/agent-deposits` | — |
| `/admin/hotspot/evoucher` | `GET /api/admin/evoucher/orders`<br>`POST /api/admin/evoucher/orders/:arg/cancel`<br>`POST /api/admin/evoucher/orders/:arg/resend`<br>`POST /api/admin/evoucher/orders/bulk-delete` | — |
| `/admin/hotspot/profile` | `GET /api/voucher-templates`<br>`GET/DELETE /api/hotspot/profiles`<br>`POST /api/hotspot/profiles/sync` | 271 |
| `/admin/hotspot/rekap-voucher` | `GET /api/hotspot/rekap-voucher`<br>`GET /api/hotspot/voucher` | 150 |
| `/admin/hotspot/template` | `POST /api/voucher-designs/validate`<br>`GET/POST /api/voucher-templates`<br>`GET /api/hotspot/profiles`<br>`GET/POST /api/voucher-templates/presets`<br>`DELETE /api/voucher-templates/:arg` | 192 |
| `/admin/hotspot/voucher` | `GET/DELETE/PATCH /api/hotspot/voucher`<br>`GET /api/hotspot/profiles`<br>`GET /api/network/routers`<br>`GET /api/hotspot/agents`<br>`GET /api/voucher-templates`<br>`POST /api/hotspot/voucher/issue/part`<br>`DELETE /api/hotspot/voucher/:arg`<br>`POST /api/hotspot/voucher/delete-multiple`<br>`POST /api/hotspot/voucher/send-whatsapp`<br>`POST /api/hotspot/voucher/bulk` | 346، 366، 428، 454، 459 |
| `/admin/collector-settlements` | `GET /api/collector/setoran`<br>`GET/POST /api/collector/setoran/unassigned`<br>`POST /api/collector/setoran/confirm` | — |
| `/admin/invoices` | `GET/PUT /api/invoices`<br>`POST /api/invoices/send-reminder`<br>`POST /api/whatsapp/broadcast-invoice`<br>`POST /api/invoices/generate`<br>`GET /api/collector/setoran/collectors` | 291، 303 |
| `/admin/invoices/import` | — | 138 |
| `/admin/keuangan` | `GET/POST /api/keuangan/categories`<br>`GET/POST/PUT/DELETE /api/keuangan/transactions` | 287، 402، 493، 503 |
| `/admin/keuangan/kewajiban` | — | 102، 111، 128، 481 |
| `/admin/keuangan/pengeluaran` | `PUT/POST/DELETE /api/keuangan/transactions` | 83، 150، 455 |
| `/admin/laporan` | `GET /api/admin/laporan` | — |
| `/admin/manual-payments` | `GET /api/manual-payments`<br>`PATCH /api/manual-payments/:arg` | — |
| `/admin/payment-gateway` | `GET /api/public/payment-gateways` | — |
| `/admin/payment-proofs` | `GET /api/admin/payment-proofs`<br>`PUT /api/admin/payment-proofs/:arg/verify` | — |
| `/admin/payment/bank-accounts` | `GET/POST /api/company` | — |
| `/admin/topup-requests` | `GET /api/admin/topup-requests`<br>`POST /api/admin/topup-requests/:arg/approve`<br>`POST /api/admin/topup-requests/:arg/reject` | — |
| `/admin/freeradius/auth-log` | `GET /api/freeradius/auth-log` | — |
| `/admin/freeradius/backup` | `GET/POST /api/admin/system/freeradius-backup`<br>`POST /api/admin/system/freeradius-backup/restore`<br>`POST /api/admin/system/freeradius-backup/upload` | — |
| `/admin/freeradius/config` | `GET /api/freeradius/config/list`<br>`POST /api/freeradius/config/read`<br>`POST /api/freeradius/config/save`<br>`POST /api/freeradius/restart` | — |
| `/admin/freeradius/logs` | `GET /api/freeradius/logs` | — |
| `/admin/freeradius/radcheck` | `GET/DELETE/POST /api/freeradius/radcheck` | — |
| `/admin/freeradius/radtest` | `POST /api/freeradius/radtest` | — |
| `/admin/freeradius/status` | `GET /api/freeradius/status`<br>`POST /api/freeradius/:arg`<br>`POST /api/freeradius/cleanup-stale` | — |
| `/admin/ippool` | — | 103، 106، 109، 120، 134، 162، 187، 205، 226 |
| `/admin/network/customers` | `GET/PUT/POST/DELETE /api/network/customers/assign`<br>`GET /api/pppoe/users` | — |
| `/admin/network/health` | `GET /api/admin/system/health-center`<br>`GET /api/network/routers/:arg/diagnostics` | — |
| `/admin/network/routers` | `GET/POST/PUT/DELETE /api/network/routers`<br>`POST /api/network/routers/status`<br>`POST /api/network/routers/test-gateway`<br>`POST /api/network/routers/test`<br>`POST /api/network/routers/:arg/setup-radius` | — |
| `/admin/network/starlink` | — | 51، 82، 100 |
| `/admin/network/unified-map` | `GET /api/network/nodes`<br>`GET /api/customers/with-location`<br>`GET /api/network/connections` | — |
| `/admin/network/vpn-client` | `GET/POST/DELETE/PUT/PATCH /api/network/vpn-client`<br>`GET/POST/PATCH /api/network/vps-wg-peer`<br>`GET /api/network/vps-l2tp-info`<br>`POST /api/network/vpn-routing`<br>`PATCH/POST /api/network/vps-l2tp-peer` | — |
| `/admin/network/vpn-server` | `GET/PUT/POST/DELETE /api/network/vpn-server`<br>`GET /api/network/vpn-client`<br>`POST /api/network/vpn-server/l2tp-control`<br>`POST /api/network/vpn-server/pptp-control`<br>`GET/POST /api/network/vps-wg-peer`<br>`POST /api/network/vpn-server/test` | 723 |
| `/admin/sessions` | `GET /api/sessions`<br>`GET /api/network/routers`<br>`GET /api/sessions/export` | 191، 218 |
| `/admin/sessions/hotspot` | `GET /api/sessions`<br>`GET /api/network/routers` | — |
| `/admin/sessions/pppoe` | `GET /api/sessions`<br>`GET /api/network/routers` | 134 |
| `/admin/notifications` | `GET/PUT/DELETE /api/notifications` | — |
| `/admin/push-notifications` | `GET/POST /api/push/send`<br>`GET /api/public/company` | — |
| `/admin/settings/email` | `GET/POST /api/settings/email`<br>`GET /api/settings/email/templates`<br>`POST /api/settings/email/test`<br>`PUT /api/settings/email/templates/:arg`<br>`GET /api/email/history` | — |
| `/admin/settings/telegram` | `GET/POST /api/telegram/settings`<br>`GET /api/telegram/backup-status`<br>`POST /api/cron/telegram`<br>`POST /api/telegram/test`<br>`POST /api/telegram/test-backup` | — |
| `/admin/settings/telegram-bot` | `GET/POST/PUT /api/telegram/bot-settings` | — |
| `/admin/tickets` | `GET /api/tickets`<br>`GET /api/tickets/stats`<br>`GET /api/tickets/dispatch-data`<br>`POST /api/tickets/upload`<br>`POST /api/tickets/dispatch` | — |
| `/admin/tickets/[id]` | `GET/PUT /api/tickets`<br>`GET/POST /api/tickets/messages`<br>`POST /api/tickets/upload` | — |
| `/admin/tickets/categories` | `GET/DELETE /api/tickets/categories` | 127 |
| `/admin/whatsapp/history` | `GET /api/whatsapp/history` | — |
| `/admin/whatsapp/notifications` | `GET/PUT /api/whatsapp/reminder-settings` | — |
| `/admin/whatsapp/providers` | `GET /api/whatsapp/providers`<br>`GET /api/whatsapp/providers/:arg/status`<br>`PUT/DELETE /api/whatsapp/providers/:arg`<br>`POST /api/whatsapp/providers/:arg/restart` | 182، 360 |
| `/admin/whatsapp/send` | `GET /api/users/list`<br>`GET /api/whatsapp/templates`<br>`POST /api/whatsapp/send`<br>`POST /api/whatsapp/broadcast` | — |
| `/admin/whatsapp/templates` | `GET /api/whatsapp/templates`<br>`PUT /api/whatsapp/templates/:arg` | — |
| `/admin/kepegawaian/absensi` | `GET/POST /api/admin/attendance`<br>`PATCH /api/admin/attendance/:arg` | — |
| `/admin/kepegawaian/gaji` | `GET /api/admin/payroll/periods`<br>`GET /api/admin/payroll/periods/:arg`<br>`GET /api/admin/payroll/profiles`<br>`DELETE /api/admin/payroll/payslips/:arg`<br>`PUT /api/admin/payroll/profiles/:arg` | 80 |
| `/admin/kepegawaian/karyawan` | `GET/POST /api/admin/employees`<br>`GET /api/admin/shifts`<br>`PATCH /api/admin/employees/:arg`<br>`DELETE /api/admin/employees/:arg/face` | — |
| `/admin/kepegawaian/kasbon` | `GET /api/admin/cash-advances`<br>`GET /api/admin/employees` | 71 |
| `/admin/kepegawaian/laporan` | `GET /api/admin/attendance/report` | — |
| `/admin/kepegawaian/pelacakan` | `GET /api/admin/tracking/live`<br>`GET /api/admin/employees` | 66 |
| `/admin` | `GET /api/dashboard/stats`<br>`GET /api/dashboard/analytics`<br>`GET /api/dashboard/new-customers`<br>`GET /api/dashboard/payment-activity`<br>`GET /api/freeradius/status`<br>`GET /api/dashboard/revenue-trend` | — |
| `/admin/auth/two-factor` | `GET /api/public/company` | — |
| `/admin/collectors` | `GET /api/collector/list`<br>`GET /api/pppoe/areas`<br>`GET /api/network/routers`<br>`PUT/DELETE /api/admin/users/:arg`<br>`POST /api/admin/users` | — |
| `/admin/download-apk` | `GET /api/admin/apk/release`<br>`GET/PUT /api/admin/apk/source`<br>`GET/POST/DELETE /api/admin/push-config`<br>`GET/POST /api/admin/apk/trigger`<br>`GET/POST /api/company`<br>`POST /api/upload/logo`<br>`GET /api/admin/apk/status` | — |
| `/admin/login` | `GET /api/public/company`<br>`POST /api/admin/auth/pre-login` | — |
| `/admin/logs/activity` | `GET /api/admin/activity-logs` | — |
| `/admin/management` | `GET /api/admin/users`<br>`GET /api/permissions`<br>`GET /api/permissions/role-templates`<br>`GET /api/pppoe/areas`<br>`POST /api/admin/permissions/sync`<br>`GET /api/admin/users/:arg/permissions`<br>`DELETE /api/admin/users/:arg` | 144 |
| `/admin/settings/cloudflare-tunnel` | `GET/POST /api/admin/cloudflare-tunnel` | — |
| `/admin/settings/company` | `GET/POST /api/company`<br>`POST /api/upload/logo`<br>`POST /api/settings/restart-services` | — |
| `/admin/settings/cron` | `GET /api/cron/status`<br>`GET/PUT/DELETE /api/cron/schedules`<br>`POST /api/cron`<br>`POST /api/settings/restart-services` | — |
| `/admin/settings/database` | `GET /api/backup/history`<br>`GET /api/backup/health`<br>`POST /api/backup/create`<br>`POST /api/backup/restore`<br>`DELETE /api/backup/delete/:arg` | — |
| `/admin/settings/footer` | `GET/POST /api/company` | — |
| `/admin/settings/isolation` | `GET/PUT /api/settings/isolation`<br>`GET/POST /api/settings/isolation/postpaid-mode` | — |
| `/admin/settings/isolation/mikrotik` | `GET /api/settings/isolation` | — |
| `/admin/settings/isolation/templates` | `GET /api/settings/isolation/templates`<br>`GET /api/settings/isolation`<br>`GET /api/public/company`<br>`PUT /api/settings/isolation/templates/:arg` | — |
| `/admin/settings/mobile-apps` | `POST /api/admin/mobile-connection` | — |
| `/admin/settings/promo-banner` | `GET/DELETE/PUT /api/settings/promo-banners`<br>`POST /api/upload/banner` | 127 |
| `/admin/settings/security` | `GET/POST/DELETE /api/admin/profile/2fa` | — |
| `/admin/system` | `GET /api/admin/system/info` | — |
| `/admin/technicians` | `GET/POST /api/admin/technicians`<br>`GET /api/pppoe/areas`<br>`PUT /api/admin/technicians/:arg/areas`<br>`PATCH/DELETE /api/admin/technicians/:arg` | — |
| `/customer` | `GET /api/public/payment-gateways`<br>`POST /api/customer/invoice/regenerate-payment`<br>`GET /api/public/company`<br>`GET /api/company/info`<br>`GET /api/customer/invoices`<br>`POST /api/customer/invoices/:arg/manual-payment`<br>`GET/POST /api/customer/wifi` | — |
| `/customer/history` | `GET /api/customer/payment-history`<br>`GET /api/public/payment-gateways`<br>`POST /api/customer/invoice/regenerate-payment`<br>`POST /api/customer/payments`<br>`POST /api/customer/payments/:arg/proof`<br>`GET /api/invoices/:arg/pdf` | — |
| `/customer/invoices` | `GET /api/customer/invoices`<br>`GET /api/company/info`<br>`GET /api/customer/invoices/payment`<br>`POST /api/customer/invoices/:arg/manual-payment` | — |
| `/customer/login` | `GET /api/public/company`<br>`POST /api/customer/auth/login`<br>`POST /api/customer/auth/send-otp`<br>`POST /api/customer/auth/verify-otp` | — |
| `/customer/profile` | `GET /api/public/company`<br>`GET /api/customer/me` | — |
| `/customer/referral` | `GET/POST /api/customer/referral`<br>`GET /api/customer/referral/rewards` | — |
| `/customer/renewal` | `GET /api/customer/me`<br>`GET /api/public/payment-gateways`<br>`GET/POST /api/customer/renewal`<br>`GET /api/company/info`<br>`POST /api/customer/invoice/regenerate-payment`<br>`POST /api/customer/invoices/:arg/manual-payment` | — |
| `/customer/speedtest` | `GET /api/public/company` | — |
| `/customer/suspend` | `GET/POST/DELETE /api/customer/suspend-request` | — |
| `/customer/tickets` | `GET /api/tickets` | — |
| `/customer/tickets/[id]` | `GET /api/tickets`<br>`GET/POST /api/tickets/messages`<br>`POST /api/customer/tickets/upload` | — |
| `/customer/tickets/create` | `GET /api/customer/me`<br>`GET /api/tickets/categories`<br>`POST /api/customer/tickets/upload`<br>`POST /api/tickets` | — |
| `/customer/topup-direct` | `GET /api/public/company`<br>`GET /api/customer/me`<br>`GET /api/public/payment-gateways`<br>`GET /api/customer/payment-methods`<br>`POST /api/customer/topup-direct` | — |
| `/customer/topup-request` | `POST /api/customer/topup-request` | — |
| `/customer/upgrade` | `GET /api/customer/me`<br>`GET /api/public/profiles`<br>`GET /api/public/payment-gateways`<br>`POST /api/customer/upgrade`<br>`POST /api/customer/upgrade-package` | — |
| `/customer/wifi` | `GET/POST /api/customer/wifi` | — |
| `/agent` | `GET /api/public/company`<br>`POST /api/agent/login`<br>`POST /api/agent/verify-otp` | — |
| `/agent/dashboard` | `GET/POST /api/agent/generate-voucher`<br>`GET /api/company/info`<br>`GET /api/agent/dashboard`<br>`POST /api/hotspot/voucher/send-whatsapp`<br>`GET /api/agent/deposit/payment-methods`<br>`POST /api/agent/deposit/create`<br>`POST /api/upload/payment-proof`<br>`POST /api/agent/deposit/manual-request` | — |
| `/agent/sessions` | `POST /api/agent/sessions` | — |
| `/agent/tickets` | `GET/POST /api/agent/tickets`<br>`GET /api/tickets/categories`<br>`POST /api/agent/tickets/:arg` | — |
| `/agent/vouchers` | `GET /api/agent/dashboard`<br>`POST /api/agent/vouchers/print-html` | — |
| `/collector/billing` | `GET /api/collector/users`<br>`GET /api/invoices/:arg/pdf`<br>`POST /api/collector/send-invoice`<br>`POST /api/collector/mark-paid`<br>`POST /api/collector/invoice-draft`<br>`POST /api/collector/promise` | — |
| `/collector/customers` | `GET /api/collector/auth/session`<br>`GET /api/collector/users` | — |
| `/collector/dashboard` | `GET /api/collector/dashboard` | — |
| `/collector/isolir` | `GET /api/collector/isolir`<br>`POST /api/collector/mark-paid` | — |
| `/collector/login` | `GET /api/public/company`<br>`POST /api/collector/auth/login` | — |
| `/collector/my-collections` | `GET /api/collector/my-collections` | — |
| `/collector/proofs` | `GET /api/collector/proofs` | — |
| `/collector/settlements` | `GET /api/collector/my-settlements`<br>`GET /api/collector/my-settlements/range` | — |
| `/technician/customers` | `GET /api/technician/customers` | — |
| `/technician/dashboard` | `GET/PATCH /api/technician/tickets` | — |
| `/technician/isolated` | `GET /api/technician/isolated` | — |
| `/technician/login` | `GET /api/public/company`<br>`POST /api/technician/auth/login` | — |
| `/technician/monitor` | `GET /api/technician/monitor` | — |
| `/technician/offline` | `GET /api/technician/offline` | — |
| `/technician/online` | `GET /api/technician/sessions` | — |
| `/technician/profile` | `GET/PUT /api/technician/profile` | — |
| `/technician/register` | `GET /api/technician/form-data`<br>`POST /api/technician/customers/create`<br>`POST /api/technician/upload` | — |
| `/technician/tickets` | `GET/PATCH /api/technician/tickets`<br>`POST /api/technician/upload` | — |
| `/daftar` | `GET /api/public/company`<br>`GET /api/public/profiles`<br>`GET /api/public/areas`<br>`POST /api/registrations`<br>`POST /api/public/upload-registration` | — |
| `/evoucher` | `GET /api/company/info`<br>`GET /api/evoucher/profiles`<br>`POST /api/evoucher/purchase` | — |
| `/evoucher/pay/[token]` | `GET /api/evoucher/order/:arg`<br>`POST /api/payment/create` | — |
| `/isolated` | `GET /api/company/info`<br>`GET /api/pppoe/users/check-isolation`<br>`POST /api/payment/create` | — |
| `/pay-manual` | `GET /api/pay/manual`<br>`POST /api/upload/payment-proof`<br>`POST /api/manual-payments` | — |
| `/pay-manual/[token]` | `GET /api/company/info`<br>`POST /api/upload/payment-proof`<br>`POST /api/manual-payments` | 47 |
| `/pay/[token]` | `GET /api/invoices/by-token/:arg`<br>`GET /api/payment/duitku-methods`<br>`POST /api/payment/create` | — |
| `/pay/qris/[orderId]` | `GET /api/payment/qris-status` | — |
| `/payment/failed` | `GET /api/company/info` | 32 |
| `/payment/pending` | — | 44 |
| `/payment/success` | `GET /api/payment/check-order`<br>`GET /api/agent/deposit/check`<br>`GET /api/invoices/check` | — |

</details>

## ملحق إغلاق التدقيق 01 · الصفحة الإضافية وأوامر التشغيل

تُضاف إلى الصفحات التاريخية الـ159 صفحة [جرد الشبكة](../frontend/src/app/admin/network/inventory/page.tsx). يخضع مدخلها في [قائمة الإدارة](../frontend/src/app/admin/AdminClientLayout.tsx) لصلاحية `routers.view`. انظر أفعال [واجهة الجرد](API-MATRIX-AR.md) وشروط الكتابة في الخادم.

| المسار وملف الصفحة | خيار القائمة | نقر | تغيير | إرسال |
|---|---|---:|---:|---:|
| [`/admin/network/inventory`](../frontend/src/app/admin/network/inventory/page.tsx) | جرد الشبكة | 10 | 6 | 2 |

يتتبّع [فحص الجرد](../frontend/scripts/phase01-census.test.mjs) تعريفات [أوامر الخادم](../backend/src/server/cron/jobs.ts) و[المشغّل المستقل](../backend/cron-runner.ts) و[التسمية العربية](../frontend/src/lib/cron-display-ar.ts) و[فروع المعالجة](../backend/src/app/api/cron/route.ts). يتضمن الجرد 31 أمرًا، ويظل `auto_stop` معطّلًا افتراضيًا. لا يُدرج الفرع القديم `radacct_retention` ضمن أوامر التشغيل أو الجدولة.

أصبح المشغّل يطابق خمسة أوامر كانت تظهر في الإعدادات ولا يجدولها. عند نشر النسخة وإعادة تشغيل المشغّل ستعمل بمواعيدها المعروضة ما لم يعطّلها المسؤول. راجع هذه الإعدادات قبل الترقية، خصوصًا الطابور والتنبيهات. يسبق الإعداد المحفوظ القيمة الافتراضية. إذا تعذّر التحقق من الجدول يتوقف التشغيل بدل افتراض موافقة المشغّل على المهمة.

| الأمر | الموعد الافتراضي بتوقيت المنشأة |
|---|---|
| `olt_poll` | كل خمس دقائق |
| `acs_alert` | كل ثلاث دقائق |
| `delivery_queue_flush` | كل دقيقتين |
| `network_health_monitor` | كل خمس دقائق |
| `backup_restore_drill` | الأحد الساعة 03:00 |

عند إعادة تشغيل المشغّل يراجع [تعويض المهام اليومية](../backend/cron-runner.ts) إصدار الفواتير والتجديد التلقائي والإيقاف التلقائي ومطابقتي RADIUS والحسابات. يعتمد الموعد اليومي المحفوظ بتوقيت المنشأة. يترك المواعيد الأسبوعية والمتكررة للجدولة العادية. لا يعوّض مهمة معطّلة أو ناجحة في اليوم نفسه. إذا تغيّر الموعد بعد تسجيل المؤقت فلا ينفّذ المؤقت القديم المهمة. أعد تشغيل المشغّل لتطبيق الموعد الجديد.

### فروق مواضع الأحداث عن الصفوف التاريخية

عند إعادة الجرد يُحصي الاختبار مواضع `onClick` و`onChange` و`onSubmit` في شجرة TypeScript ضمن ملفات الصفحة نفسها، ويعرض مجموعًا مستقلًا لسائر الواجهة. تتغيّر الأعداد عند نقل التنفيذ إلى مكوّن مشترك أو استبدال النموذج بتحويل. لا تعني الأصفار أن وجهة الدفع تعطّلت. تعرض الصفوف التالية القيم المحدّثة للصفحات السابقة التي تغيّر فيها موضع واحد على الأقل.

| الصفحة | نقر | تغيير | إرسال |
|---|---:|---:|---:|
| `/admin/pppoe/users` | 62 | 18 | 0 |
| `/admin/pppoe/users/[id]` | 10 | 0 | 0 |
| `/admin/pppoe/users/new` | 13 | 32 | 1 |
| `/admin/hotspot/profile` | 12 | 28 | 1 |
| `/admin/hotspot/voucher` | 39 | 19 | 1 |
| `/admin/freeradius/auth-log` | 3 | 2 | 0 |
| `/admin/network/routers` | 24 | 14 | 1 |
| `/admin/network/starlink` | 9 | 5 | 1 |
| `/admin/kepegawaian/karyawan` | 11 | 11 | 0 |
| `/pay-manual` | 0 | 0 | 0 |
| `/pay-manual/[token]` | 0 | 0 | 0 |
