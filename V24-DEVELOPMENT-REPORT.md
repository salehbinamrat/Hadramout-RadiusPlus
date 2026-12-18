# حضرموت راديوس 2 | تقرير تطوير 24.0.0

**الحالة** مرشّح للتجربة الميدانية. يبيّن [تقرير التحقق](V24-VERIFICATION-REPORT.md) نتائج التنفيذ، وتعرض [قائمة المسائل المتبقية](V24-REMAINING-ISSUES.md) شروط الانتقال إلى خادم فعلي.

المصدر الوحيد هو `Hadramout-Radius2-Developed-v23-Final.zip`. بصمته SHA-256 هي `4b4e002eadcc6c06d2d7a094e2db77a33a8a7a95e8346605e6110988a4bb86a6`. بقيت بنية Next.js 16 وPrisma وMariaDB وFreeRADIUS وتطبيقات Flutter الخمسة. لم يُستبدل المشروع أو يُجلب مشروع بديل.

## تغييرات تؤثر على التشغيل

| المجال | السلوك الذي عولج | ما أصبح يحدث |
|---|---|---|
| أول دخول | كان تثبيت التوقيت والقيود موزعًا بين مساري قبول الكرت ومزامنته | تستخدم الخدمتان `activateVoucher`. يثبت طلب واحد `firstLoginAt` مع مراعاة حالة الكرت وحد الصلاحية السابق. تدخل القيود المستحقة في المعاملة نفسها. |
| جلسات RADIUS | تحديث تراكمي أقدم للجلسة قد يعيد رقمًا أصغر أو حالة مفتوحة | يحافظ مشغّل MariaDB للهوية `acctuniqueid` نفسها على أكبر عدّادات البايتات والوقت وتاريخ التحديث، ويحفظ أول نهاية مسجلة. تبقى كتابة المحاسبة في SQL. |
| قبول الدخول | كان استدعاء ما بعد المصادقة في ملف الموقع اختياريًا | أصبح ملف الموقع المرفق يشترط نجاح تأكيد الدخول ويحترم الرفض. يبقى إشعار المحاسبة اللاحق مستقلًا عن حفظ محاسبة SQL. يجب اختبار هذا التغيير مع الخدمة الفعلية قبل النشر. |
| عرض الجلسات وفصلها | احتاج ربط الراوتر والجلسة إلى معالجة العناوين المشتركة والفصل بين المصدرين | تُستبعد العناوين الملتبسة من أهداف RADIUS. يقتصر الفصل على الجلسة والراوتر المحددين بعد التحقق من النطاق والنتيجة. يعرض المسار المحلي جلسات الجهاز بمعرفاتها دون إنشاء صفوف محاسبة اصطناعية. |
| تقارير الإيرادات | إمكان إعادة تسعير سجل تاريخي ناقص بعد تعديل الباقة | تُقرأ لقطات التكلفة والبيع والعمولة والاشتراك. القيمة 0 محفوظة، أما المفقودة فتحمل دلالة «غير مثبت» أو تدخل في عدد السجلات الناقصة. لا يُنشئ الترحيل أسعارًا تقديرية. |
| تحصيل الفاتورة | كان الحجز والتسجيل المحاسبي منفصلين بين قنوات الدفع | تجتمع الدفعة والقيد وانتقال حالة الفاتورة في معاملة. عند تعذر القيد تتراجع المعاملة. قفل الفاتورة يحجز محاولة محلية قبل الاتصال ببوابة الدفع. |
| توقيت التقارير | استخدم الطلب الشهري خصائص غير موجودة، واختلفت إعدادات المثبّت عن توقيت التطبيق | تستخدم الحدود بداية اليوم المشمولة والنهاية المستبعدة بتوقيت عدن. التخزين الزمني في التثبيت الجديد UTC. تظل الأوقات المسجلة وتفضيلات الشركات القائمة محفوظة. |
| الطباعة | أثر مقاس الصفحة الثابت ومحاذاة صورة الرمز على تخطيط الطباعة | تُطبق شبكة A4 المخزنة وتُحترم أبعاد الورق الحراري التي يحددها برنامج الطباعة. الخط والخلفية وQR مضمنة محليًا. أزال عرض صورة الرمز كعنصر كتلي تجاوزًا قدره 5 بكسلات في نموذج الاختبار. |

## نطاق الحسابات والمسارات

أُحصي 459 ملف `route.ts` في شجرة API الخلفية. انصب التنفيذ على المسارات المدرجة في سجل الملفات. العدد يصف حجم الشجرة، ولا يثبت اكتمال التحقق من كل صلاحية وطريقة HTTP أو العزل الشامل لكل مستأجر.

- أُدخل نطاق المشغّل والراوتر والمنطقة والوكيل في تقارير واستعلامات الجلسات والخرائط والتصدير المعنية. يتعامل استعلام الإيرادات مع الصيغ المعروفة للنطاق ويوقف العملية عند ورود صيغة غير مدعومة. تختلف بيانات دفتر الأستاذ العام عن بيانات مبيعات الكروت والفواتير المتاحة للنطاق المحدد.
- تستخدم جلسات الوكيل ربطًا في SQL يستند إلى هوية الوكيل. جرى تقليل حقول الاستجابة وإبقاء معلومات الاتصال اللازمة للفصل داخل الخادم. يستلزم تحرير المنطقة الزمنية صلاحية الإعدادات، ويقتصر التغيير على اختيار توقيت الشركة.
- بقي وضع RADIUS معتمدًا على FreeRADIUS. لا تضيف هذه التعديلات نسخًا للكروت إلى Hotspot Users أو PPP Secrets أو User Manager. لم يتغير بروتوكول RouterOS. لم يتوفر جهاز للإقرار بالتوافق الميداني مع v6 وv7.
- تخضع إشعارات الدفع التي عُدّلت للتحقق الخاص بالبوابة المفعلة، وتُفحص مبالغ التسوية قبل التسجيل. يُحفظ ملخص في سجل المعالجة. لم يُنفّذ مسح مستقل لاكتشاف الثغرات أو اختبار اختراق أو تدقيق شامل لكل ملف سجل.

## المحاسبة والتقارير

- وُسع استعمال `historical-pricing.ts` القائم في V23. يُلتقط السعر وقت إصدار الطلب، وتستخدم التصفية والتقارير والتصدير والطباعة اللقطات المتاحة. السعر الحي يخص العرض الجديد وتسعير إصدار جديد. تحتاج السجلات المفقودة إلى مستند أصلي قبل إتمام التسوية. يشير `unestablishedCount` إلى النقص، وقد يكون إجمالي المبالغ المعلومة جزئيًا.
- تستخدم قنوات سداد الفاتورة المعنية `bookInvoiceReceipt`. يُستأنف رابط المحاولة المطابق عند توفره، ويتلقى الطلب المتعارض نتيجة تعارض بدل البدء المتزامن. فترة الانتظار المحلية 24 ساعة. حُصرت مبالغ هذا المسار في ريالات صحيحة موجبة ضمن نطاق الحقل. يتطلب هذا القرار مراجعة اتفاق كل مزوّد.
- انتقلت التجميعات المعنية في التحليلات واتجاه الإيراد وتقرير الوكيل وملخص الدفعات إلى SQL. تُصفّى التواريخ على عمود الوقت الأصلي قبل تحويل تسمية الفترة إلى توقيت عدن. يُحدّد نطاق جلسات RADIUS قبل إرجاع التفاصيل، وقد تظل قراءة الجهاز المحلي مرتبطة بعدد جلساته الفعلية.
- حد الصفحة في قائمة الجلسات 500 وفي جلسات الوكيل 1000. لقوائم تقرير الوكيل حد 5000، ولتصدير الكروت ومجموعات الملخص حد 10000. يُطلب تضييق النطاق عند تجاوزه. هذا يختلف عن تصفح تقرير غير محدود. حد طلب الطباعة 500 كرت وتبقى ميزانية HTML سارية.

## الهجرات والبناء والتثبيت

حُفظت هجرات V23 الست كما وردت. أضيفت الهجرات التالية.

1. `20261218220000_v24_pricing_and_indexes` تضيف حقول اللقطة القابلة للفراغ في `voucher_orders` وفهرسين للمبيعات. لا يُزال الفهرس المكرر على حالة الكرت وانتهائه إلا بعد التحقق من تطابق تعريفَي الفهرسين.
2. `20261219001000_v24_radacct_counters` تنشئ مشغّل الحماية من تراجع عدادات الجلسة. يلزم التحقق منه بشكل منفصل عن مقارنة مخطط Prisma.
3. `20261219002000_v24_company_timezone` تضبط قيمة الشركة الافتراضية الجديدة على `Asia/Aden`. لا تُرحّل الأوقات المسجلة ولا تُعدّل قيم الشركات الحالية.

عولجت أخطاء TypeScript الثلاثة في حدود شهر لوحة الوكيل ومفتاح عمود المبلغ في التصدير. بقي `strict` مفعّلًا وأُلغي تجاهل أخطاء البناء في الحزمتين. انتقلت حماية صفحات الإدارة إلى `frontend/src/proxy.ts` بعد اختبار NextAuth. احتُفظ بحماية حفظ القوالب `expectedUpdatedAt` وبالتجميعات المنفذة في V23.

يفصل المثبّت الجديد التثبيت النظيف عن الترقية. يتعرّف على جذر الأرشيف من ملفاته، وينشئ إعدادات اتصال للتثبيت الجديد عند غيابها ويستبعد القيم الخاصة من ملخص التثبيت. يتوقف عند وجود إعدادات FreeRADIUS سابقة بدل حذفها. يُبنى الإصدار في مجلد مستقل وتُتحقق قابلية استعادة النسخة قبل التبديل. عند فشل المرحلة المحمية يستعيد المسار ملفات التطبيق ويعيد تشغيلها. يُترك قرار استعادة البيانات لمشغّل الخادم لحماية القيود التي قد تُكتب بعد النسخ.

## الواجهة وتطبيقات الجوال

- جرى توحيد إصدار الحزم الأربع وتطبيقات الجوال الخمسة على `24.0.0` مع أرقام بناء منفصلة. بقيت حزمة الواجهة المشتركة الداخلية للجوال مستقلة.
- عُدّلت تنسيقات المبالغ والوقت، وحقول في شاشات الموظفين والشركة والعميل والكروت، وطباعة الوكيل. نُسخ خط Cairo من الواجهة نفسها مع رخصته ليعمل الخادم دون تحميل شبكة.
- أضيف جرد قابل للتشغيل لمسارات التطبيقات واختبارات لعقد إعداد الخادم وآلية الجلسة. يؤكد الجرد توافق أشكال المسارات المستخرجة فقط.
- أُزيلت ثلاث شاشات ONT مع مراجعها التي تعارضت مع نطاق الإصدار المرفق الخالي من وظائف الألياف غير المدعومة في الجوال. تُذكر الملفات بالاسم أدناه. لم يُشغّل Flutter للتأكد من جميع مسارات التنقل بعد التغيير.
- حُفظت تقارير V23 ومعلومات الإصدارات السابقة كمرجع تاريخي. استُبعدت ستة سجلات تشغيل قديمة من الأرشيف، مع مجلدات التبعيات والبناء وملفات المختبر. لا يشكل اجتياز فحص الهوية برهانًا على تعريب جميع النصوص والمفاتيح القديمة.

## سجل الملفات

المقارنة بمحتوى ملفات V23 بعد استبعاد نواتج البناء والتبعيات. يظهر نقل الملف كحذف وإضافة. يشمل العدد التقارير الثلاثة.

### الملفات المضافة (25)

- `V24-DEVELOPMENT-REPORT.md`
- `V24-REMAINING-ISSUES.md`
- `V24-VERIFICATION-REPORT.md`
- `backend/prisma/migrations/20261218220000_v24_pricing_and_indexes/migration.sql`
- `backend/prisma/migrations/20261219001000_v24_radacct_counters/migration.sql`
- `backend/prisma/migrations/20261219002000_v24_company_timezone/migration.sql`
- `backend/public/fonts/Cairo-Regular.ttf`
- `backend/public/fonts/OFL-Cairo.txt`
- `backend/src/server/finance/invoice-receipt.ts`
- `backend/src/server/finance/payment-amount.ts`
- `backend/src/server/finance/payment-reservation.ts`
- `backend/src/server/finance/revenue-series.ts`
- `backend/src/server/finance/voucher-recap.ts`
- `backend/src/server/services/radius/agent-session-page.ts`
- `backend/src/server/services/radius/session-page.ts`
- `backend/src/server/services/radius/target.ts`
- `backend/src/server/services/radius/voucher-activation.ts`
- `backend/tests/v24-mariadb-live.ts`
- `backend/tests/v24-print-browser.cjs`
- `backend/tests/v24-print-live.cjs`
- `backend/tests/v24-regressions.test.mjs`
- `backend/tests/v24-runtime.test.ts`
- `frontend/src/proxy.ts`
- `mobile/scripts/api-contracts.mjs`
- `mobile/scripts/api-contracts.test.mjs`

### الملفات المعدّلة (125)

- `CHANGELOG.md`
- `README.md`
- `VERSION`
- `backend/cron-runner.ts`
- `backend/freeradius-config/sites-available/default`
- `backend/freeradius-config/sites-enabled/default`
- `backend/next.config.ts`
- `backend/package.json`
- `backend/prisma/schema.prisma`
- `backend/src/app/api/admin/users/[id]/renewal/route.ts`
- `backend/src/app/api/agent/dashboard/route.ts`
- `backend/src/app/api/agent/generate-voucher/route.ts`
- `backend/src/app/api/agent/record-sales/route.ts`
- `backend/src/app/api/agent/sessions/route.ts`
- `backend/src/app/api/billing/first-invoice-preview/route.ts`
- `backend/src/app/api/company/route.ts`
- `backend/src/app/api/customer/dashboard/route.ts`
- `backend/src/app/api/customer/packages/route.ts`
- `backend/src/app/api/customer/profile/route.ts`
- `backend/src/app/api/customer/renewal/route.ts`
- `backend/src/app/api/customer/upgrade-package/route.ts`
- `backend/src/app/api/customers/with-location/route.ts`
- `backend/src/app/api/dashboard/analytics/route.ts`
- `backend/src/app/api/dashboard/revenue-trend/route.ts`
- `backend/src/app/api/dashboard/stats/route.ts`
- `backend/src/app/api/evoucher/purchase/route.ts`
- `backend/src/app/api/hotspot/agent-report/route.ts`
- `backend/src/app/api/hotspot/agents/[id]/history/route.ts`
- `backend/src/app/api/hotspot/agents/route.ts`
- `backend/src/app/api/hotspot/rekap-voucher/export/route.ts`
- `backend/src/app/api/hotspot/rekap-voucher/route.ts`
- `backend/src/app/api/hotspot/voucher/export/route.ts`
- `backend/src/app/api/invoices/generate/route.ts`
- `backend/src/app/api/invoices/route.ts`
- `backend/src/app/api/keuangan/export/route.ts`
- `backend/src/app/api/manual-payments/[id]/route.ts`
- `backend/src/app/api/manual-payments/route.ts`
- `backend/src/app/api/network/nodes/route.ts`
- `backend/src/app/api/payment/create/route.ts`
- `backend/src/app/api/payment/webhook/route.ts`
- `backend/src/app/api/pppoe/users/bulk/route.ts`
- `backend/src/app/api/radius/accounting/route.ts`
- `backend/src/app/api/radius/authorize/route.ts`
- `backend/src/app/api/radius/coa/route.ts`
- `backend/src/app/api/radius/post-auth/route.ts`
- `backend/src/app/api/sessions/disconnect/route.ts`
- `backend/src/app/api/sessions/route.ts`
- `backend/src/app/api/settings/timezone/route.ts`
- `backend/src/lib/timezone.ts`
- `backend/src/lib/utils/export.ts`
- `backend/src/lib/utils/templateRenderer.ts`
- `backend/src/lib/utils/validation.ts`
- `backend/src/lib/voucher-print-policy.ts`
- `backend/src/server/app-version.ts`
- `backend/src/server/cron/additional-jobs.ts`
- `backend/src/server/cron/invoice-jobs.ts`
- `backend/src/server/finance/historical-pricing.ts`
- `backend/src/server/services/hotspot.service.ts`
- `backend/src/server/services/kepegawaian.service.ts`
- `backend/src/server/services/payment/invoice-payment.service.ts`
- `backend/src/server/services/payment/order-settlement.service.ts`
- `backend/src/server/services/payment/payment-attempt.service.ts`
- `backend/src/server/services/payment/xendit.service.ts`
- `backend/src/server/services/pppoe.service.ts`
- `backend/src/server/services/radius/hotspot-sync.service.ts`
- `backend/src/server/services/voucher-print.service.ts`
- `backend/tests/cron-schedule.test.ts`
- `backend/tests/first-period-quote.test.ts`
- `backend/tests/invoice-generate-day.test.ts`
- `backend/tests/p0-stabilization.test.mjs`
- `backend/tests/payment-concurrency-db.test.ts`
- `backend/tests/secret-vault.test.mjs`
- `backend/tests/stability-and-controls.test.mjs`
- `backend/tests/timezone.test.ts`
- `backend/tests/v23-hardening.test.mjs`
- `backend/tests/v4-audit-hardening.test.mjs`
- `deploy/deploy.sh`
- `frontend/next.config.ts`
- `frontend/package.json`
- `frontend/production/ecosystem.config.js`
- `frontend/production/install-wizard.html`
- `frontend/src/app/admin/hotspot/rekap-voucher/page.tsx`
- `frontend/src/app/admin/hotspot/voucher/page.tsx`
- `frontend/src/app/admin/kepegawaian/absensi/page.tsx`
- `frontend/src/app/admin/kepegawaian/gaji/page.tsx`
- `frontend/src/app/admin/kepegawaian/kasbon/page.tsx`
- `frontend/src/app/admin/kepegawaian/laporan/page.tsx`
- `frontend/src/app/admin/kepegawaian/pelacakan/page.tsx`
- `frontend/src/app/admin/kepegawaian/shift/RosterTab.tsx`
- `frontend/src/app/admin/sessions/page.tsx`
- `frontend/src/app/admin/settings/company/page.tsx`
- `frontend/src/app/evoucher/pay/[token]/page.tsx`
- `frontend/src/lib/timezone.ts`
- `frontend/vps-install/common.sh`
- `frontend/vps-install/debian/install-mariadb.sh`
- `frontend/vps-install/install-app.sh`
- `frontend/vps-install/install-freeradius.sh`
- `frontend/vps-install/install-pm2.sh`
- `frontend/vps-install/safe-update/db-backup-verify.sh`
- `frontend/vps-install/safe-update/worker.sh`
- `frontend/vps-install/vps-installer-debian.sh`
- `frontend/vps-install/vps-installer.sh`
- `mobile/admin_app/lib/core/crud/lookups.dart`
- `mobile/admin_app/lib/core/formatters.dart`
- `mobile/admin_app/lib/features/more/more_menu_screen.dart`
- `mobile/admin_app/lib/features/network_map/network_map_screen.dart`
- `mobile/admin_app/lib/features/pppoe/pppoe_user_form.dart`
- `mobile/admin_app/lib/features/resources/network_resources.dart`
- `mobile/admin_app/lib/features/resources/settings_resources.dart`
- `mobile/admin_app/pubspec.yaml`
- `mobile/agent_app/lib/core/formatters.dart`
- `mobile/agent_app/lib/features/print/voucher_print.dart`
- `mobile/agent_app/pubspec.yaml`
- `mobile/collector_app/lib/core/crud/lookups.dart`
- `mobile/collector_app/lib/core/formatters.dart`
- `mobile/collector_app/lib/features/more/more_screen.dart`
- `mobile/collector_app/lib/features/notifications/notifications_screen.dart`
- `mobile/collector_app/pubspec.yaml`
- `mobile/customer_app/lib/core/formatters.dart`
- `mobile/customer_app/lib/features/more/profile_screen.dart`
- `mobile/customer_app/pubspec.yaml`
- `mobile/technician_app/lib/core/formatters.dart`
- `mobile/technician_app/pubspec.yaml`
- `package.json`
- `packages/shared-types/package.json`

### الملفات المحذوفة أو المنقولة (10)

- `MOBILE_TEST_RESULTS.log`
- `STABILIZATION_TEST_RESULTS.log`
- `docs/radius2-evidence/RADIUS2_BRANDING.log`
- `docs/radius2-evidence/RADIUS2_MOBILE_CONFIG.log`
- `docs/radius2-evidence/RADIUS2_REGRESSION.log`
- `docs/radius2-evidence/independence-before.log`
- `frontend/src/middleware.ts`
- `mobile/admin_app/lib/features/ont_removal/ont_removal_screen.dart`
- `mobile/collector_app/lib/features/ont/ont_screen.dart`
- `mobile/technician_app/lib/features/ont/ont_screen.dart`
