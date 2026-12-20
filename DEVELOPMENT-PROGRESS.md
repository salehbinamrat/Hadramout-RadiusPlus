# تقدّم التطوير

[الخطة](MASTER-DEVELOPMENT-PLAN.md) · [المشكلات](ISSUES-REGISTER.md) · [الاختبارات](TEST-RESULTS.md) · [القياسات](PERFORMANCE-REPORT.md) · [الاستئناف](NEXT-TASK.md)

## 20 ديسمبر 2026 · الطلب اليدوي الثاني · تفاصيل المشترك

[طلب المرحلة 22](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22) · [التعديل البرمجي f3f0f0c9](https://github.com/salehbinamrat/Hadramout-RadiusPlus/commit/f3f0f0c941b6427db6c03a76fa365a48d7b3ceaa) · [فحوص آخر تعديل](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22/checks)

بقي `main` على `33880839bdaaa3144c09924cfe820e3e25c78df1`، وكان رأس الطلب الوحيد المفتوح `81ed71b5fe1f15b4398808bbd902d707e08b771b`. تطابقت شجرة الملفات قبل التعديل ونجحت مسارات الفحص السبعة للرأس السابق. أعيدت مراجعة الطلبات المدمجة 12–14 و18–21. روجعت 28 نتيجة ناجحة مرتبطة برؤوس تلك الطلبات.

- أُصلحت الوجهات الثلاث المثبتة في الفهرس. يفصل [مسار الفاتورة](docs/API-MATRIX-AR.md) المعاينة والتأكيد المحصورين بمشترك عن الإنشاء الجماعي. يوثّق [سجل المشكلات](ISSUES-REGISTER.md) سبب تغيير جسم الطلب للتوافق مع الخادم القديم.
- صُحّح عزل الجلسة النشطة والسجل في تفاصيل المشترك قبل الترقيم. ربطت القائمة الإدارية وحوارات الفاتورة والخدمة الصلاحيات بالحساب الحالي. لا يعتمد تأكيد قديم عقب تبديل الدور.
- راجع [الجرد](docs/PHASE-04-INDIRECT-AR.md) 93 موضعًا غير مباشر. أضيف فحص 23 موضعًا مغلّفًا تعطي 24 فرعًا للمسار والفعل. بقي العدد المباشر 669 بعد إضافة طلب الفاتورة وإزالة استدعاء صلاحيات مكرّر من تخطيط الإدارة.
- نجحت [الاختبارات المحلية](TEST-RESULTS.md) ودوّنت [قياسات قاعدة البيانات](PERFORMANCE-REPORT.md). أُصلحت الوجهات الثلاث ضمن هذا النطاق. يستمر تدقيق عزل القوائم والاستدعاءات الأخرى والذاكرة في المرحلة 01، لذلك لم تُعتمد نسبة إنجاز شاملة أو جاهزية ميدانية.

## 20 ديسمبر 2026 · المرحلة 01 · طلب يدوي

- [طلب المرحلة #22](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22) على `codex/phase-01-manual-topup-retry`. المرحلة مفتوحة. لم يبدأ العمل على المرحلة 02. لا يُحسب جرد الصفحات قبولًا وظيفيًا، ولا تُقدّر نسبة جزئية قبل إكمال حصر حالات القبول.
- تحقّقت مطابقة 2,590 ملفًا مع شجرة [الأساس 33880839](https://github.com/salehbinamrat/Hadramout-RadiusPlus/commit/33880839bdaaa3144c09924cfe820e3e25c78df1). نجح [فحص main](https://github.com/salehbinamrat/Hadramout-RadiusPlus/actions/runs/50594985302). روجعت الطلبات المدمجة 12–14 و18–21 مع فحوصها، وربطت [الخطة](MASTER-DEVELOPMENT-PLAN.md) الأعمال القديمة بالمراحل الجديدة. لا يثبت نجاحها وحده سلامة إعادة إرسال الشحن.
- التغيير الأول هو [الترحيل 18](https://github.com/salehbinamrat/Hadramout-RadiusPlus/commit/d2be8bdd991988592dbe2d60f2495e73df95bc92) والثاني [حماية المحاولة واختباراتها](https://github.com/salehbinamrat/Hadramout-RadiusPlus/commit/4e25360a57532979826f33e56599697a869ffccb). استُخدم مختبر معزول فقط. يبيّن [سجل فحوص الطلب](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22/checks) حالة آخر تعديل.

## الحصر الأولي عند الأساس

| النطاق | نتيجة التحليل | حدود الاستنتاج |
|---|---|---|
| مصادر TypeScript وTSX | 394 ملفًا في `frontend/src` و798 في `backend/src`. حُصرت 7,213 و4,966 عقدة دالة ذات جسم على الترتيب بما فيها الدوال المضمّنة. | أعداد مواضع في الشجرة النحوية، وقد تتكرر الدالة داخل الملف. |
| واجهة الويب | 160 ملف صفحة في الواجهة. 1,546 خاصية `onClick` و898 `onChange` و54 `onSubmit`. | لا تعادل عدد الأزرار الفريدة. راجع [القائمة وفجوات التنقل](docs/OPTIONS-MATRIX-AR.md). |
| مسارات البيانات | 473 مسارًا، 701 زوج فعل ومسار. تطابقت 669 نقطة استدعاء ويب مباشرة. صنّف الفاحص 93 موضعًا غير مباشر. | يتطلب كل موضع غير مباشر متابعة يدوية. راجع [الفهرس](docs/API-MATRIX-AR.md). |
| التطبيقات | 286 ملف Dart عبر خمسة تطبيقات و340 موضعًا صريحًا وفق فاحص العقود. | راجعنا `postForm` للشحن يدويًا لأنه خارج الأنماط التي يحصيها الفاحص. |
| مسارات VPS والسحابة | عميل VPN وخادمه ونفق Cloudflare والبوابة وملفات النشر. | [خريطة الجرد والقياسات المطلوبة](PERFORMANCE-REPORT.md). |

## ب01 من الشاشة إلى الدخل

1. [نموذج الويب](frontend/src/app/customer/topup-request/page.tsx) يمرّ من `handleSubmit` إلى [حفظ المحاولة](frontend/src/lib/manual-topup.ts) ثم [customerApi.topupRequest](frontend/src/lib/api/customer.ts). [تطبيق المشترك](mobile/customer_app/lib/features/topup/topup_screen.dart) يمرّ من `_submit` إلى [topupManual](mobile/customer_app/lib/features/topup/topup_provider.dart).
2. يتحقق [POST](backend/src/app/api/customer/topup-request/route.ts) من جلسة المشترك ومحتوى النموذج عبر [topupRequestId وparseTopupForm](backend/src/server/finance/topup-request.ts). تُسلسل طلبات الحساب نفسه بقفل صفّه. يجمع مفتاح الطلب بين هوية الحساب ومعرّف المحاولة، وتربط بصمة ثانية المبلغ والطريقة والملاحظة ومحتوى الصورة. لا يُنشأ ملف إثبات أو إشعار جديد في الإعادة المطابقة.
3. يعرض [مسار الإدارة](backend/src/app/api/admin/topup-requests/route.ts) طلبات النطاق. تُراجع صلاحية `invoices.approve` عند القرار، ويفحص [decideTopup](backend/src/server/finance/review-topup.ts) المشترك والقيد السابق. عند الاعتماد وحده ينشئ الفاتورة ويستدعي [settleInvoice](backend/src/server/finance/settle-invoice.ts) لتحديث الدفع والرصيد ودفتر الدخل معًا. تبقى الفاتورة السابقة وحالة الرفض كما هما عند الإعادة.
