# فهرس مسارات البيانات والجهات التي تستدعيها

## جرد 22 ديسمبر 2026 · 9039326

يوجد 477 ملف `route.ts` في `backend/src/app/api` وثلاثة في `frontend/src/app/api`. لا تدخل معالجات بيانات البيان الخمسة خارج مجلد api في هذا العد. الجرد لا يثبت تنفيذ كل فعل. لا مسار جديد في [دفعة الملحق](../MASTER-DEVELOPMENT-PLAN.md).

| الطلب الحالي | القرار الموجود وحدود التوسّع |
|---|---|
| GET وPOST على `/api/antennas` | جلسة وصلاحية `antennas.view` ثم نطاق الراوتر والمنطقة ومنح الفعل. C01 وC03 وC05 تحتاج اختبار سحب الإذن قبل تنفيذ الطلب المؤجل. |
| GET على `/api/network/inventory` و`/api/network/connections` | الجرد يفحص `routers.view` والنطاق، والروابط تفحص `network.view` ونطاقًا عامًا. يلزم حصر طرفي العلاقة خادميًا في C02 دون منح مستخدم محدود صلاحية عامة. |
| GET على `/api/dashboard/revenue-trend` و`/api/keuangan/expenses` | `dashboard.view` و`keuangan.view` تباعًا. يلزم تفويض البنود المساهمة في C04 وC06 مستقلًا عن حق رؤية الإجمالي. لا ينشئ C07 قيدًا. |
| GET على `/api/admin/system/health-center` | يتحقق من `dashboard.view` أو `network.view`. يلزم رد خاص بالعرض المقيد في C08. يحظر تمرير حمولة الإدارة الكاملة للشاشة. |
| GET وPOST على `/api/admin/system/changelog` | جلسة مدير عام وتحقق من الحساب الفعلي. لا تعني صلاحية العرض في C03 أو C08 أمرًا بالتحديث في C09. |

## فهرس التدقيق السابق

[الفحص والجدول](FUNCTIONAL-AUDIT-AR.md) · [صفحات الويب](OPTIONS-MATRIX-AR.md) · [نسخة الفحص 970f453](https://github.com/salehbinamrat/Hadramout-RadiusPlus/tree/970f4535297cb9b0158792abeb4bdf4e58328e89)

### تحديث المرحلة 01 · [الطلب 22](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22)

على الأساس `33880839` بلغ الجرد 473 مسارًا و701 زوج فعل ومسار. تُضاف إلى الجرد التاريخي [معاينة أثر الباقة GET](../backend/src/app/api/hotspot/profiles/impact/route.ts) و[التحكم في وصول الكرت POST](../backend/src/app/api/hotspot/voucher/access/route.ts) و[إخراج دفعة PDF عبر POST](../backend/src/app/api/hotspot/voucher/issue/pdf/route.ts).

يرسل [الويب](../frontend/src/lib/api/customer.ts) و[تطبيق المشترك عبر postForm](../mobile/customer_app/lib/features/topup/topup_provider.dart) إلى [POST /api/customer/topup-request](../backend/src/app/api/customer/topup-request/route.ts). في `multipart/form-data` يقبل الخادم حقل `requestId` أو ترويسة `Idempotency-Key` بنمط `^[A-Za-z0-9_-]{16,96}$`. إذا أُرسلا معًا فيجب تطابقهما. تكرار الحقل أو تعارض المعرّفين يعيد 400. تغيير البيانات الصالحة مع المعرّف نفسه للحساب نفسه يعيد 409. يعيد الطلب المطابق 200 مع `replayed: true` ونفس `transaction.id` وحالته `PENDING` أو `SUCCESS` أو `FAILED`. يبقى رد الإنشاء الجديد `replayed: false`. راجع [حدود التوافق](../TEST-RESULTS.md) للعملاء بلا مفتاح.

#### ضبط المناطق والأوامر المعلّقة

تتطلب قراءة [المناطق](../backend/src/app/api/pppoe/areas/route.ts) إذن `customers.view` ونطاقًا حيًا. يجمع الرد بين `userCount` و`_count.users` بالمرشّح نفسه. يُعاد 403 لمن لا يملك نطاقًا، و409 عند محاولة حذف منطقة مرتبطة بموظف. التعديل والحذف والإنشاء للمدير العام فقط. تظهر سجلات `disconnect_review` في قائمة الأوامر المتعثّرة بقيمة `canRetry=false`، دون حمولة التنفيذ.

#### فاتورة المشترك

يدعم [POST /api/invoices/generate](../backend/src/app/api/invoices/generate/route.ts) طريقتين لا يجوز خلطهما. يُشترط `invoices.create` في كل طلب.

- من صفحة المشترك، أرسل `userId` النصّي و`targetMonth` بصيغة `YYYY-MM` و`preview: true`. يرد الخادم بحقل `preview` للهوية والباقة والمبلغ والاستحقاق ونسخة المعاينة `token` دون إصدار. عند التأكيد أرسل المعرّف والشهر نفسيهما و`previewToken` و`skipExisting: true` و`sendWa: false`. لا تُرسل `scope` في الخطوتين. يقرّر الخادم المبلغ من سعر الاشتراك المثبت والخصم والضريبة.
- يستمر الإصدار المباشر القديم مع `scope: single` ومعرّف واحد، أو `scope: all` دون معرّف، ضمن النطاق المصرح به. لا يقبل حقول المعاينة. يرفض الخادم المعاملات غير المعروفة أو المتعارضة برمز 400، وفقد الصلاحية برمز 403. يرد 404 للمشترك غير المتاح و409 لمعاينة متغيرة أو دورة مفوترة أو غير مستحقة.

تتحقق قراءة التفاصيل وسجل الجلسات للمشغّل المقيّد من ملكية عنوان جهاز النفاذ قبل ترتيب النتائج وترقيمها. راجع [التدقيق](PHASE-04-INDIRECT-AR.md).

#### عزل حالة الاتصال والمصادقة · الدفعة الثالثة

| الطلب | حدّ النطاق وعقد الرد |
|---|---|
| [قائمة المشتركين](../backend/src/app/api/pppoe/users/route.ts) و[الاستطلاع](../backend/src/app/api/pppoe/users/online-status/route.ts) و[التصدير](../backend/src/app/api/pppoe/users/export/route.ts) | بعد التحقق من صلاحية المشتركين، يُطبّق تقاطع الراوتر والمنطقة. يلزم تطابق المشترك والراوتر لاحتساب جلسة في النطاق المقيّد أو عند اختيار راوتر بعينه. يقع مرشّح الاتصال قبل الترقيم والتصدير. يحتفظ المدير العام برؤية الإجمالي عند عدم حصر جهاز بعينه. |
| [نشاط المشترك](../backend/src/app/api/pppoe/users/%5Bid%5D/activity/route.ts) مع `type=auth` | بعد إثبات صلاحية الحساب والمشترك تعيد القراءة المقيّدة `200` مع `data: []` و`unavailableReason: AUTH_NAS_UNVERIFIABLE`. لا يعني ذلك غياب محاولات الدخول. يبقى رفض النطاق 403 والمشترك غير المرئي 404. |
| [سجل FreeRADIUS العام](../backend/src/app/api/freeradius/auth-log/route.ts) | تشترط الصفوف والبحث والإحصاءات معًا `settings.view` ودور المدير العام النشط من قاعدة البيانات. يُرفض المشغّل المقيّد برمز 403. لا يظهر حقل كلمة المرور. |
| [تفويض RADIUS](../backend/src/app/api/radius/authorize/route.ts) و[تثبيت القبول](../backend/src/app/api/radius/post-auth/route.ts) | طلبان داخليان محليان. يتحقق كل منهما من عنوان مصدر الحزمة وفرادة الراوتر ونشاطه وملكية الحساب وحالته. يُرفض تعارض الكرت والمشترك. ردّ HTTP 200 قد يحمل `control:Auth-Type=Reject`. الحكم النهائي هو ردّ FreeRADIUS. [التحقق](antennas/RADIUS-SQL-AR.md#live-policy) |
| [حالة الاتصالات](../backend/src/app/api/radius/connection-status/route.ts) | حالة `unverified` عند غياب دليل على المصادقة الخاصة بالجهاز، أو عدم إجراء الفحص. لا تُسند آخر محاولات جميع المواقع لكل راوتر. |
| [تجربة الربط الميدانية](../backend/src/app/api/radius/field-check/route.ts) | يتطلب `network.view` وراوترًا نشطًا ضمن النطاق ومصدرًا فريدًا. يبدأ `routerId` الجولة بتوقيت قاعدة البيانات، وتعرض إعادة الطلب مع `since` أول 30 محاولة خلال 24 ساعة. لا يرسل طلبات إلى الراوتر. |

أكملت [مراجعة فروع الويب](PHASE-04-INDIRECT-AR.md) مطابقة العناوين والأفعال المتبقية. يُختبر كل دور وحقل استجابة على حدة.

#### الدفعة الرابعة · حدود الاستجابات والكتابة

نقطة البدء `/api/pppoe/` ما لم يُذكر مسار كامل. أحصى الفاحص 474 مسارًا و671 موضع استدعاء ويب مباشرًا و93 موضعًا غير مباشر. لا يُعاد احتساب الفهرس التاريخي أدناه كاختبارات صلاحية.

| العملية | الصلاحية وحدود البيانات | التنفيذ والتحقق |
|---|---|---|
| `GET users` و`GET users/{id}` | عرض المشتركين ضمن النطاق. تُستبعد كلمة المرور والرموز والوثائق. طلب `includeDocuments=1` يحتاج حق التعديل أو المدير العام. | [قائمة الحقول](../backend/src/server/services/subscriber-register.ts) و[اختبار ب08](../backend/tests/subscriber-register.mariadb.lab.ts) |
| `GET users/{id}/password` | عرض المشتركين ومدير عام نشط. يُسلّم حقل واحد بعد تسجيل معرّف المستهدف وصاحب الطلب دون كلمة المرور. لا تخزين مؤقت. | [مسار الكشف](../backend/src/app/api/pppoe/users/%5Bid%5D/password/route.ts) و[اختبار الذاكرة دون اتصال](../frontend/scripts/subscriber-privacy.test.mjs) |
| `GET users/bulk?type=export` و`GET users/export` | كلمات المرور تتطلب `includePassword=true` ومديرًا عامًا. مرشح المدفوع وغير المدفوع يحتاج `invoices.view`. يظل تصدير النسخة الاحتياطية أوسع من القائمة في حالات التوقف. | [CSV](../backend/src/app/api/pppoe/users/bulk/route.ts) و[Excel وبيانات PDF](../backend/src/app/api/pppoe/users/export/route.ts) |
| `POST users` و`PUT users` و`PUT users/{id}` | يتحقق الخادم من التعيين الفعلي والوجهة عند التحرير، ومن الوجهة عند الإنشاء. تختلف حالة تعارض الكتابة 409 عن تعذّر العثور في النطاق 404. | [خدمة الاشتراك](../backend/src/server/services/pppoe.service.ts) · [التعديل الجماعي والحالة](../backend/tests/pppoe-bulk-scope.test.mjs) |
| `customers` و`customers/bulk` و`customers/export` | التعيين للمنطقة والاشتراكات المرتبطة، مع رفض تعديل هوية مشتركة خارج حدود الموظف. يتطلب إنشاء هوية مستقلة نطاقًا يسمح بسجل غير مربوط براوتر. | [تجارب سجل العملاء](../backend/tests/pppoe-customer-scope.test.mjs) |
| `GET` و`POST approvals` | تُعرض الوثائق في مراجعة الطلب لمن يملك حق التعديل. يُقبل قرار واحد لسجل معلّق. لا يتضمن الرد بيانات دخول. | [اختبار الموافقة](../backend/tests/pppoe-approvals.test.mjs) و[التسجيل العام](../backend/tests/registration-credentials.test.mjs) |
| وعود السداد عبر GET وPOST وDELETE على users/{id}/promise | النطاق الحالي والاشتراك المعتمد، وإحداثيات الزيارة للمدير العام فقط. يفحص الخادم ارتباط الفاتورة ويقيّد العزل بالراوتر داخل المعاملة. يبقى تحديث الجلسة والإشعار بعد الحفظ مع احتمال تعذّرهما. | [اختبارات الوعود](../backend/tests/payment-promise-scope.test.mjs) |
| المعاينة وفحص المزامنة وإصلاحها | يثبت الخادم جهاز المشترك ويمنع إعادة كتابة حساب غامض الملكية. تُمنع صيانة المجموعة المشتركة لغير المدير العام. | [المزامنة الفردية](../backend/tests/pppoe-sync-scope.test.mjs) و[الصيانة](../backend/tests/pppoe-maintenance.test.mjs) |
| `POST /api/customer/topup-request` | لا تكفي البصمة وحدها لإرجاع الطلب. يفحص الخادم جلسة المشترك بعد قفل صفه ويعيد التحقق من الصف السابق. | [اختبارات السباق](../backend/tests/topup-proof-replay.test.mjs) · [مصفوفة رفع الملفات](PHASE-01-MOBILE-FORMS-AR.md) |

### ملاحظات الفهرس التاريخي

في [5C.2](PHASE-05C2-AR.md) يدعم [ستارلينك](../backend/src/app/api/network/starlink/route.ts) البحث والترقيم وربط الطرفية والتحقق من السجل أثناء الفحص. يتتبع عرض الخريطة صفحات [العقد](../backend/src/app/api/network/nodes/route.ts) و[الوصلات](../backend/src/app/api/network/connections/route.ts) و[المشتركين](../backend/src/app/api/customers/with-location/route.ts) ونطاقها.

أضافت [5C.1](PHASE-05C1-AR.md) مسار [جرد الشبكة](../backend/src/app/api/network/inventory/route.ts) بأفعال GET وPOST وPUT وPATCH للويب وتطبيق الإدارة. تتطلب القراءة صلاحية عرض الراوترات وتخضع الكتابة لفحص الإدارة والنطاق. في الجلسات اللحظية افحص حالة كل مصدر، فتعذّر المصدرين يعيد 503.

أضافت 5B.1 مسار [نسخ المصروفات](../backend/src/app/api/keuangan/expenses/repeat/route.ts) بالفعل `POST` للويب وتطبيق الإدارة مع مرجع ثابت لكل بند. أضافت 5B.2 مسار [كشف مشترك](../backend/src/app/api/pppoe/users/%5Bid%5D/billing/route.ts) بالفعل `GET` للويب وتطبيق الإدارة، ومعاينة في [الإشعارات](../backend/src/app/api/pppoe/users/send-notification/route.ts) بالفعل `POST`. الأرقام أدناه تخص نسخة الفحص الأصلية.

يضم الفهرس 467 مسارًا و692 زوجًا مختلفًا من الفعل والمسار في 464 ملف خادم وثلاثة ملفات ضمن واجهة الويب. افتح رابط المسار لمراجعة معالجه. رمز **ويب** يشير لاستدعاء مباشر من مصدر الويب، وتشير الرموز **إ** للإدارة و**و** للوكيل و**ح** للمحصّل و**ع** للعميل و**ف** للفني في تطبيقات الهاتف.

وجد التحليل استدعاءات ويب مباشرة لـ 436 زوجًا، واستدعاءات هاتف صريحة لـ 316 زوجًا، ويشترك الطرفان في 256 منها. تحتاج الأزواج الـ196 التي تحمل شرطة إلى مراجعة مصدر الاستدعاء قبل أي قرار، ومنها مسارات داخلية وطلبات مجدولة وعناوين تُبنى وقت التشغيل. يوجد 105 مسارًا لا تغطي المطابقة المباشرة أيًا من أفعاله. لا تدل الشرطة وحدها على وجود عطل أو على إمكان حذف الخيار.

استُخرجت النتائج من قواعد [مطابقة الويب](../frontend/scripts/web-api-surface.test.mjs) و[مطابقة الجوال](../mobile/scripts/api-contracts.mjs) بعد ربط كل موضع بالمعالج وتوحيد المتغيّرات وإزالة التكرار. فُكّ طلب خدمة FreeRADIUS المتغيّر إلى إجراءاته الثلاثة. احتُسبت البدائل عندما يختار الموضع بين فعلين. لا يتحقق هذا الفهرس من جسم الطلب أو شكل الرد أو اكتمال الصفحات أو النجاح على الأجهزة. يظهر ستارلينك مثلًا بشرطة لأن صفحته ترسل العنوان عبر متغيّر، واختُبر تدفقه على حدة.

## `addon-types` · 2

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/antennas`](../backend/src/app/api/antennas/route.ts) | `GET` ويب، مراقبة ضمن النطاق<br>`POST` ويب، أمر مقيد بالصلاحية ومفتاح المختبر |
| [`/api/addon-types`](../backend/src/app/api/addon-types/route.ts) | `GET` ويب، إ<br>`POST` — |
| [`/api/addon-types/[id]`](../backend/src/app/api/addon-types/%5Bid%5D/route.ts) | `DELETE` ويب<br>`PUT` ويب |

## `admin` · 94

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/admin/activity-logs`](../backend/src/app/api/admin/activity-logs/route.ts) | `GET` ويب، إ |
| [`/api/admin/agent-deposits`](../backend/src/app/api/admin/agent-deposits/route.ts) | `GET` ويب، إ<br>`PATCH` ويب، إ |
| [`/api/admin/apk/file`](../backend/src/app/api/admin/apk/file/route.ts) | `GET` — |
| [`/api/admin/apk/release`](../backend/src/app/api/admin/apk/release/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/admin/apk/source`](../backend/src/app/api/admin/apk/source/route.ts) | `GET` ويب<br>`PUT` ويب |
| [`/api/admin/apk/status`](../backend/src/app/api/admin/apk/status/route.ts) | `GET` ويب، إ |
| [`/api/admin/apk/trigger`](../backend/src/app/api/admin/apk/trigger/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/admin/attendance`](../backend/src/app/api/admin/attendance/route.ts) | `DELETE` —<br>`GET` ويب<br>`POST` ويب<br>`PUT` — |
| [`/api/admin/attendance/[id]`](../backend/src/app/api/admin/attendance/%5Bid%5D/route.ts) | `PATCH` ويب |
| [`/api/admin/attendance/report`](../backend/src/app/api/admin/attendance/report/route.ts) | `GET` ويب |
| [`/api/admin/auth/logout-log`](../backend/src/app/api/admin/auth/logout-log/route.ts) | `POST` ويب |
| [`/api/admin/auth/pre-login`](../backend/src/app/api/admin/auth/pre-login/route.ts) | `POST` ويب، إ |
| [`/api/admin/auth/verify`](../backend/src/app/api/admin/auth/verify/route.ts) | `POST` ويب |
| [`/api/admin/auth/verify-2fa`](../backend/src/app/api/admin/auth/verify-2fa/route.ts) | `POST` ويب |
| [`/api/admin/cash-advances`](../backend/src/app/api/admin/cash-advances/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/admin/cash-advances/[id]/cancel`](../backend/src/app/api/admin/cash-advances/%5Bid%5D/cancel/route.ts) | `POST` — |
| [`/api/admin/cash-advances/[id]/decide`](../backend/src/app/api/admin/cash-advances/%5Bid%5D/decide/route.ts) | `POST` — |
| [`/api/admin/cash-advances/[id]/disburse`](../backend/src/app/api/admin/cash-advances/%5Bid%5D/disburse/route.ts) | `POST` — |
| [`/api/admin/cash-advances/[id]/repay`](../backend/src/app/api/admin/cash-advances/%5Bid%5D/repay/route.ts) | `POST` — |
| [`/api/admin/cloudflare-tunnel`](../backend/src/app/api/admin/cloudflare-tunnel/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/admin/download-apk`](../backend/src/app/api/admin/download-apk/route.ts) | `GET` — |
| [`/api/admin/employees`](../backend/src/app/api/admin/employees/route.ts) | `GET` ويب<br>`POST` ويب |
| [`/api/admin/employees/[id]`](../backend/src/app/api/admin/employees/%5Bid%5D/route.ts) | `PATCH` ويب |
| [`/api/admin/employees/[id]/face`](../backend/src/app/api/admin/employees/%5Bid%5D/face/route.ts) | `DELETE` ويب |
| [`/api/admin/evoucher/orders`](../backend/src/app/api/admin/evoucher/orders/route.ts) | `GET` ويب، إ |
| [`/api/admin/evoucher/orders/[id]/cancel`](../backend/src/app/api/admin/evoucher/orders/%5Bid%5D/cancel/route.ts) | `POST` ويب |
| [`/api/admin/evoucher/orders/[id]/resend`](../backend/src/app/api/admin/evoucher/orders/%5Bid%5D/resend/route.ts) | `POST` ويب |
| [`/api/admin/evoucher/orders/bulk-delete`](../backend/src/app/api/admin/evoucher/orders/bulk-delete/route.ts) | `POST` ويب، إ |
| [`/api/admin/external-tasks/failed`](../backend/src/app/api/admin/external-tasks/failed/route.ts) | `GET` — |
| [`/api/admin/external-tasks/retry`](../backend/src/app/api/admin/external-tasks/retry/route.ts) | `POST` — |
| [`/api/admin/external-tasks/stats`](../backend/src/app/api/admin/external-tasks/stats/route.ts) | `GET` — |
| [`/api/admin/invoices/import`](../backend/src/app/api/admin/invoices/import/route.ts) | `GET` —<br>`POST` — |
| [`/api/admin/ippool`](../backend/src/app/api/admin/ippool/route.ts) | `DELETE` إ<br>`GET` ويب، إ<br>`POST` — |
| [`/api/admin/ippool/[...path]`](../backend/src/app/api/admin/ippool/%5B...path%5D/route.ts) | `DELETE` —<br>`GET` إ<br>`POST` —<br>`PUT` إ |
| [`/api/admin/isolate-user`](../backend/src/app/api/admin/isolate-user/route.ts) | `POST` — |
| [`/api/admin/isolated-users`](../backend/src/app/api/admin/isolated-users/route.ts) | `GET` ويب، إ |
| [`/api/admin/laporan`](../backend/src/app/api/admin/laporan/route.ts) | `GET` ويب، إ |
| [`/api/admin/mobile-connection`](../backend/src/app/api/admin/mobile-connection/route.ts) | `POST` ويب |
| [`/api/admin/payment-proofs`](../backend/src/app/api/admin/payment-proofs/route.ts) | `GET` ويب، إ |
| [`/api/admin/payment-proofs/[id]/verify`](../backend/src/app/api/admin/payment-proofs/%5Bid%5D/verify/route.ts) | `PUT` ويب، إ |
| [`/api/admin/payroll/payslips/[id]`](../backend/src/app/api/admin/payroll/payslips/%5Bid%5D/route.ts) | `DELETE` ويب<br>`POST` — |
| [`/api/admin/payroll/periods`](../backend/src/app/api/admin/payroll/periods/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/admin/payroll/periods/[id]`](../backend/src/app/api/admin/payroll/periods/%5Bid%5D/route.ts) | `DELETE` —<br>`GET` ويب |
| [`/api/admin/payroll/periods/[id]/approve`](../backend/src/app/api/admin/payroll/periods/%5Bid%5D/approve/route.ts) | `POST` — |
| [`/api/admin/payroll/periods/[id]/generate`](../backend/src/app/api/admin/payroll/periods/%5Bid%5D/generate/route.ts) | `POST` — |
| [`/api/admin/payroll/periods/[id]/pay`](../backend/src/app/api/admin/payroll/periods/%5Bid%5D/pay/route.ts) | `POST` — |
| [`/api/admin/payroll/profiles`](../backend/src/app/api/admin/payroll/profiles/route.ts) | `GET` ويب |
| [`/api/admin/payroll/profiles/[employeeId]`](../backend/src/app/api/admin/payroll/profiles/%5BemployeeId%5D/route.ts) | `PUT` ويب |
| [`/api/admin/permissions/sync`](../backend/src/app/api/admin/permissions/sync/route.ts) | `POST` ويب |
| [`/api/admin/pppoe/radius-sync`](../backend/src/app/api/admin/pppoe/radius-sync/route.ts) | `GET` —<br>`POST` — |
| [`/api/admin/pppoe/repair-auto-stop`](../backend/src/app/api/admin/pppoe/repair-auto-stop/route.ts) | `GET` ويب<br>`POST` ويب |
| [`/api/admin/pppoe/sync-all-radius`](../backend/src/app/api/admin/pppoe/sync-all-radius/route.ts) | `POST` — |
| [`/api/admin/pppoe/users/[id]/deposit`](../backend/src/app/api/admin/pppoe/users/%5Bid%5D/deposit/route.ts) | `GET` ويب<br>`POST` ويب، إ |
| [`/api/admin/profile/2fa`](../backend/src/app/api/admin/profile/2fa/route.ts) | `DELETE` ويب، إ<br>`GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/admin/push-config`](../backend/src/app/api/admin/push-config/route.ts) | `DELETE` ويب<br>`GET` ويب<br>`POST` ويب |
| [`/api/admin/push-notifications`](../backend/src/app/api/admin/push-notifications/route.ts) | `GET` إ<br>`POST` إ |
| [`/api/admin/push-token`](../backend/src/app/api/admin/push-token/route.ts) | `DELETE` إ<br>`POST` إ |
| [`/api/admin/referrals`](../backend/src/app/api/admin/referrals/route.ts) | `GET` ويب |
| [`/api/admin/referrals/[id]`](../backend/src/app/api/admin/referrals/%5Bid%5D/route.ts) | `POST` ويب، إ |
| [`/api/admin/referrals/config`](../backend/src/app/api/admin/referrals/config/route.ts) | `GET` ويب، إ<br>`PUT` ويب، إ |
| [`/api/admin/registrations`](../backend/src/app/api/admin/registrations/route.ts) | `GET` ويب، إ |
| [`/api/admin/registrations/[id]`](../backend/src/app/api/admin/registrations/%5Bid%5D/route.ts) | `DELETE` ويب، إ |
| [`/api/admin/registrations/[id]/approve`](../backend/src/app/api/admin/registrations/%5Bid%5D/approve/route.ts) | `POST` ويب، إ |
| [`/api/admin/registrations/[id]/mark-installed`](../backend/src/app/api/admin/registrations/%5Bid%5D/mark-installed/route.ts) | `POST` ويب، إ |
| [`/api/admin/registrations/[id]/reject`](../backend/src/app/api/admin/registrations/%5Bid%5D/reject/route.ts) | `POST` ويب، إ |
| [`/api/admin/search`](../backend/src/app/api/admin/search/route.ts) | `GET` ويب |
| [`/api/admin/settings/isolation`](../backend/src/app/api/admin/settings/isolation/route.ts) | `GET` —<br>`PUT` — |
| [`/api/admin/settings/isolation/mikrotik-script`](../backend/src/app/api/admin/settings/isolation/mikrotik-script/route.ts) | `GET` إ |
| [`/api/admin/shift-roster`](../backend/src/app/api/admin/shift-roster/route.ts) | `GET` ويب<br>`POST` ويب |
| [`/api/admin/shifts`](../backend/src/app/api/admin/shifts/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/admin/shifts/[id]`](../backend/src/app/api/admin/shifts/%5Bid%5D/route.ts) | `DELETE` ويب<br>`PATCH` ويب |
| [`/api/admin/suspend-requests`](../backend/src/app/api/admin/suspend-requests/route.ts) | `GET` ويب، إ |
| [`/api/admin/suspend-requests/[id]`](../backend/src/app/api/admin/suspend-requests/%5Bid%5D/route.ts) | `PUT` ويب، إ |
| [`/api/admin/system/changelog`](../backend/src/app/api/admin/system/changelog/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/admin/system/freeradius-backup`](../backend/src/app/api/admin/system/freeradius-backup/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/admin/system/freeradius-backup/download`](../backend/src/app/api/admin/system/freeradius-backup/download/route.ts) | `GET` — |
| [`/api/admin/system/freeradius-backup/restore`](../backend/src/app/api/admin/system/freeradius-backup/restore/route.ts) | `POST` ويب، إ |
| [`/api/admin/system/freeradius-backup/upload`](../backend/src/app/api/admin/system/freeradius-backup/upload/route.ts) | `POST` ويب |
| [`/api/admin/system/health-center`](../backend/src/app/api/admin/system/health-center/route.ts) | `GET` ويب |
| [`/api/admin/system/info`](../backend/src/app/api/admin/system/info/route.ts) | `GET` ويب، إ |
| [`/api/admin/technicians`](../backend/src/app/api/admin/technicians/route.ts) | `GET` ويب، إ<br>`POST` ويب |
| [`/api/admin/technicians/[id]`](../backend/src/app/api/admin/technicians/%5Bid%5D/route.ts) | `DELETE` ويب<br>`PATCH` ويب، إ |
| [`/api/admin/technicians/[id]/areas`](../backend/src/app/api/admin/technicians/%5Bid%5D/areas/route.ts) | `GET` —<br>`PUT` ويب |
| [`/api/admin/topup-requests`](../backend/src/app/api/admin/topup-requests/route.ts) | `GET` ويب، إ |
| [`/api/admin/topup-requests/[id]/approve`](../backend/src/app/api/admin/topup-requests/%5Bid%5D/approve/route.ts) | `POST` ويب، إ |
| [`/api/admin/topup-requests/[id]/reject`](../backend/src/app/api/admin/topup-requests/%5Bid%5D/reject/route.ts) | `POST` ويب، إ |
| [`/api/admin/tracking/live`](../backend/src/app/api/admin/tracking/live/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/admin/tracking/trail`](../backend/src/app/api/admin/tracking/trail/route.ts) | `GET` — |
| [`/api/admin/users`](../backend/src/app/api/admin/users/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/admin/users/[id]`](../backend/src/app/api/admin/users/%5Bid%5D/route.ts) | `DELETE` ويب<br>`PUT` ويب، إ |
| [`/api/admin/users/[id]/permissions`](../backend/src/app/api/admin/users/%5Bid%5D/permissions/route.ts) | `DELETE` —<br>`GET` ويب، إ<br>`PUT` — |
| [`/api/admin/users/[id]/renewal`](../backend/src/app/api/admin/users/%5Bid%5D/renewal/route.ts) | `GET` —<br>`POST` — |
| [`/api/admin/work-locations`](../backend/src/app/api/admin/work-locations/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/admin/work-locations/[id]`](../backend/src/app/api/admin/work-locations/%5Bid%5D/route.ts) | `DELETE` ويب<br>`PATCH` ويب |

## `agent` · 19

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/agent/dashboard`](../backend/src/app/api/agent/dashboard/route.ts) | `GET` ويب، و، كشف الحساب عبر view=statement |
| [`/api/agent/deposit/check`](../backend/src/app/api/agent/deposit/check/route.ts) | `GET` ويب |
| [`/api/agent/deposit/create`](../backend/src/app/api/agent/deposit/create/route.ts) | `POST` ويب، و |
| [`/api/agent/deposit/manual-request`](../backend/src/app/api/agent/deposit/manual-request/route.ts) | `POST` ويب، و |
| [`/api/agent/deposit/payment-methods`](../backend/src/app/api/agent/deposit/payment-methods/route.ts) | `GET` ويب، و |
| [`/api/agent/deposit/webhook`](../backend/src/app/api/agent/deposit/webhook/route.ts) | `POST` — |
| [`/api/agent/generate-voucher`](../backend/src/app/api/agent/generate-voucher/route.ts) | `GET` ويب، و<br>`POST` ويب، و |
| [`/api/agent/login`](../backend/src/app/api/agent/login/route.ts) | `POST` ويب، و |
| [`/api/agent/logout`](../backend/src/app/api/agent/logout/route.ts) | `POST` ويب، و |
| [`/api/agent/notifications`](../backend/src/app/api/agent/notifications/route.ts) | `DELETE` ويب<br>`GET` ويب، و<br>`PUT` ويب، و |
| [`/api/agent/push-token`](../backend/src/app/api/agent/push-token/route.ts) | `DELETE` و<br>`POST` و |
| [`/api/agent/record-sales`](../backend/src/app/api/agent/record-sales/route.ts) | `POST` — |
| [`/api/agent/sessions`](../backend/src/app/api/agent/sessions/route.ts) | `GET` نسخ الوكيل السابقة<br>`POST` ويب، و |
| [`/api/agent/tickets`](../backend/src/app/api/agent/tickets/route.ts) | `GET` ويب، و<br>`POST` ويب، و |
| [`/api/agent/tickets/[id]`](../backend/src/app/api/agent/tickets/%5Bid%5D/route.ts) | `GET` و<br>`POST` ويب، و |
| [`/api/agent/tickets/upload`](../backend/src/app/api/agent/tickets/upload/route.ts) | `POST` — |
| [`/api/agent/verify-otp`](../backend/src/app/api/agent/verify-otp/route.ts) | `POST` ويب، و |
| [`/api/agent/voucher-batches`](../backend/src/app/api/agent/voucher-batches/route.ts) | `GET` سجل الإصدار ومخزون الدفعة المصرح به |
| [`/api/agent/voucher-templates`](../backend/src/app/api/agent/voucher-templates/route.ts) | `GET` و |
| [`/api/agent/vouchers/access`](../backend/src/app/api/agent/vouchers/access/route.ts) | `POST` طلب تعليق أو استئناف أو إيقاف غير المستخدم للمراجعة |
| [`/api/agent/vouchers/sell`](../backend/src/app/api/agent/vouchers/sell/route.ts) | `POST` إثبات بيع الكرت الصادر للوكيل نقدًا |
| [`/api/agent/vouchers/print-html`](../backend/src/app/api/agent/vouchers/print-html/route.ts) | `POST` طباعة القالب وتأكيد المخزون ونتيجة الطباعة وتحضير مشاركة PDF خاصة |

## `attendance` · 4

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/attendance/me`](../backend/src/app/api/attendance/me/route.ts) | `GET` ح، ف |
| [`/api/attendance/me/check-in`](../backend/src/app/api/attendance/me/check-in/route.ts) | `POST` — |
| [`/api/attendance/me/check-out`](../backend/src/app/api/attendance/me/check-out/route.ts) | `POST` — |
| [`/api/attendance/me/face`](../backend/src/app/api/attendance/me/face/route.ts) | `POST` — |

## `auth` · 2

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/auth/[...nextauth]`](../frontend/src/app/api/auth/%5B...nextauth%5D/route.ts) | `GET` إ<br>`POST` إ |
| [`/api/auth/logout-log`](../frontend/src/app/api/auth/logout-log/route.ts) | `POST` ويب |

## `backup` · 9

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/backup`](../backend/src/app/api/backup/route.ts) | `GET` إ<br>`POST` — |
| [`/api/backup/create`](../backend/src/app/api/backup/create/route.ts) | `POST` ويب، إ |
| [`/api/backup/delete/[id]`](../backend/src/app/api/backup/delete/%5Bid%5D/route.ts) | `DELETE` ويب |
| [`/api/backup/download/[id]`](../backend/src/app/api/backup/download/%5Bid%5D/route.ts) | `GET` — |
| [`/api/backup/health`](../backend/src/app/api/backup/health/route.ts) | `GET` ويب، إ |
| [`/api/backup/history`](../backend/src/app/api/backup/history/route.ts) | `GET` ويب |
| [`/api/backup/restore`](../backend/src/app/api/backup/restore/route.ts) | `POST` ويب |
| [`/api/backup/telegram/settings`](../backend/src/app/api/backup/telegram/settings/route.ts) | `GET` إ<br>`PUT` إ |
| [`/api/backup/telegram/test`](../backend/src/app/api/backup/telegram/test/route.ts) | `POST` إ |

## `billing` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/billing/first-invoice-preview`](../backend/src/app/api/billing/first-invoice-preview/route.ts) | `POST` ويب |

## `cash-advance` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/cash-advance/me`](../backend/src/app/api/cash-advance/me/route.ts) | `GET` ف<br>`POST` ف |

## `collector` · 23

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/collector/auth/login`](../backend/src/app/api/collector/auth/login/route.ts) | `POST` ويب، ح |
| [`/api/collector/auth/logout`](../backend/src/app/api/collector/auth/logout/route.ts) | `POST` ويب، ح |
| [`/api/collector/auth/session`](../backend/src/app/api/collector/auth/session/route.ts) | `GET` ويب، ح |
| [`/api/collector/confirm-settlement`](../backend/src/app/api/collector/confirm-settlement/route.ts) | `DELETE` إ<br>`POST` إ |
| [`/api/collector/dashboard`](../backend/src/app/api/collector/dashboard/route.ts) | `GET` ويب، ح |
| [`/api/collector/history`](../backend/src/app/api/collector/history/route.ts) | `GET` ح |
| [`/api/collector/invoice-draft`](../backend/src/app/api/collector/invoice-draft/route.ts) | `POST` ويب، ح |
| [`/api/collector/isolir`](../backend/src/app/api/collector/isolir/route.ts) | `GET` ويب، ح |
| [`/api/collector/list`](../backend/src/app/api/collector/list/route.ts) | `GET` ويب |
| [`/api/collector/mark-paid`](../backend/src/app/api/collector/mark-paid/route.ts) | `POST` ويب، ح |
| [`/api/collector/my-collections`](../backend/src/app/api/collector/my-collections/route.ts) | `GET` ويب، ح |
| [`/api/collector/my-settlements`](../backend/src/app/api/collector/my-settlements/route.ts) | `GET` ويب، ح |
| [`/api/collector/my-settlements/range`](../backend/src/app/api/collector/my-settlements/range/route.ts) | `GET` ويب، ح |
| [`/api/collector/notifications`](../backend/src/app/api/collector/notifications/route.ts) | `GET` ويب، ح<br>`POST` ويب، ح |
| [`/api/collector/promise`](../backend/src/app/api/collector/promise/route.ts) | `POST` ويب، ح |
| [`/api/collector/proofs`](../backend/src/app/api/collector/proofs/route.ts) | `GET` ويب، ح |
| [`/api/collector/push-token`](../backend/src/app/api/collector/push-token/route.ts) | `DELETE` ح<br>`POST` ح |
| [`/api/collector/send-invoice`](../backend/src/app/api/collector/send-invoice/route.ts) | `POST` ويب |
| [`/api/collector/setoran`](../backend/src/app/api/collector/setoran/route.ts) | `GET` ويب، إ |
| [`/api/collector/setoran/collectors`](../backend/src/app/api/collector/setoran/collectors/route.ts) | `GET` ويب |
| [`/api/collector/setoran/confirm`](../backend/src/app/api/collector/setoran/confirm/route.ts) | `POST` ويب |
| [`/api/collector/setoran/unassigned`](../backend/src/app/api/collector/setoran/unassigned/route.ts) | `GET` ويب<br>`POST` ويب |
| [`/api/collector/users`](../backend/src/app/api/collector/users/route.ts) | `GET` ويب، ح |

## `company` · 2

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/company`](../backend/src/app/api/company/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/company/info`](../backend/src/app/api/company/info/route.ts) | `GET` ويب، و |

## `cron` · 4

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/cron`](../backend/src/app/api/cron/route.ts) | `GET` إ<br>`POST` ويب |
| [`/api/cron/schedules`](../backend/src/app/api/cron/schedules/route.ts) | `DELETE` ويب، إ<br>`GET` ويب، إ<br>`PUT` ويب، إ |
| [`/api/cron/status`](../backend/src/app/api/cron/status/route.ts) | `GET` ويب |
| [`/api/cron/telegram`](../backend/src/app/api/cron/telegram/route.ts) | `GET` —<br>`POST` ويب |

## `customer-addons` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/customer-addons/[id]`](../backend/src/app/api/customer-addons/%5Bid%5D/route.ts) | `DELETE` ويب، إ |

## `customer` · 36

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/customer/app-notices`](../backend/src/app/api/customer/app-notices/route.ts) | `GET` ع |
| [`/api/customer/auth/bypass-login`](../backend/src/app/api/customer/auth/bypass-login/route.ts) | `POST` — |
| [`/api/customer/auth/login`](../backend/src/app/api/customer/auth/login/route.ts) | `POST` ويب، ع |
| [`/api/customer/auth/logout`](../backend/src/app/api/customer/auth/logout/route.ts) | `POST` ويب |
| [`/api/customer/auth/send-otp`](../backend/src/app/api/customer/auth/send-otp/route.ts) | `POST` ويب، ع |
| [`/api/customer/auth/verify-otp`](../backend/src/app/api/customer/auth/verify-otp/route.ts) | `POST` ويب، ع |
| [`/api/customer/auto-renewal`](../backend/src/app/api/customer/auto-renewal/route.ts) | `POST` ع |
| [`/api/customer/dashboard`](../backend/src/app/api/customer/dashboard/route.ts) | `GET` ع |
| [`/api/customer/invoice/regenerate-payment`](../backend/src/app/api/customer/invoice/regenerate-payment/route.ts) | `POST` ويب |
| [`/api/customer/invoices`](../backend/src/app/api/customer/invoices/route.ts) | `GET` ويب، ع |
| [`/api/customer/invoices/[id]/manual-payment`](../backend/src/app/api/customer/invoices/%5Bid%5D/manual-payment/route.ts) | `POST` ويب |
| [`/api/customer/invoices/payment`](../backend/src/app/api/customer/invoices/payment/route.ts) | `GET` ويب، ع |
| [`/api/customer/login`](../backend/src/app/api/customer/login/route.ts) | `POST` — |
| [`/api/customer/me`](../backend/src/app/api/customer/me/route.ts) | `GET` ويب، ع |
| [`/api/customer/notifications`](../backend/src/app/api/customer/notifications/route.ts) | `GET` ويب، ع<br>`PATCH` ويب، ع |
| [`/api/customer/notifications/[id]/read`](../backend/src/app/api/customer/notifications/%5Bid%5D/read/route.ts) | `POST` — |
| [`/api/customer/packages`](../backend/src/app/api/customer/packages/route.ts) | `GET` — |
| [`/api/customer/payment-history`](../backend/src/app/api/customer/payment-history/route.ts) | `GET` ويب |
| [`/api/customer/payment-methods`](../backend/src/app/api/customer/payment-methods/route.ts) | `GET` ويب، ع |
| [`/api/customer/payments`](../backend/src/app/api/customer/payments/route.ts) | `GET` —<br>`POST` ويب |
| [`/api/customer/payments/[id]/proof`](../backend/src/app/api/customer/payments/%5Bid%5D/proof/route.ts) | `POST` ويب |
| [`/api/customer/profile`](../backend/src/app/api/customer/profile/route.ts) | `GET` —<br>`PATCH` — |
| [`/api/customer/push-token`](../backend/src/app/api/customer/push-token/route.ts) | `DELETE` ع<br>`POST` ع |
| [`/api/customer/referral`](../backend/src/app/api/customer/referral/route.ts) | `GET` ويب، ع<br>`POST` ويب، ع |
| [`/api/customer/referral/rewards`](../backend/src/app/api/customer/referral/rewards/route.ts) | `GET` ويب |
| [`/api/customer/renewal`](../backend/src/app/api/customer/renewal/route.ts) | `GET` ويب، ع<br>`POST` ويب، ع |
| [`/api/customer/suspend-request`](../backend/src/app/api/customer/suspend-request/route.ts) | `DELETE` ويب، ع<br>`GET` ويب، ع<br>`POST` ويب، ع |
| [`/api/customer/tickets`](../backend/src/app/api/customer/tickets/route.ts) | `GET` ع<br>`POST` ع |
| [`/api/customer/tickets/upload`](../backend/src/app/api/customer/tickets/upload/route.ts) | `POST` ويب |
| [`/api/customer/topup-direct`](../backend/src/app/api/customer/topup-direct/route.ts) | `POST` ويب، ع |
| [`/api/customer/topup-request`](../backend/src/app/api/customer/topup-request/route.ts) | `POST` ويب |
| [`/api/customer/upgrade`](../backend/src/app/api/customer/upgrade/route.ts) | `POST` ويب، ع |
| [`/api/customer/upgrade-package`](../backend/src/app/api/customer/upgrade-package/route.ts) | `POST` ويب، ع |
| [`/api/customer/usage`](../backend/src/app/api/customer/usage/route.ts) | `GET` ع |
| [`/api/customer/voucher-status`](../backend/src/app/api/customer/voucher-status/route.ts) | `GET` ع |
| [`/api/customer/wifi`](../backend/src/app/api/customer/wifi/route.ts) | `GET` ويب، ع<br>`POST` ويب، ع |

## `customers` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/customers/with-location`](../backend/src/app/api/customers/with-location/route.ts) | `GET` ويب |

## `dashboard` · 6

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/dashboard/analytics`](../backend/src/app/api/dashboard/analytics/route.ts) | `GET` ويب، إ |
| [`/api/dashboard/new-customers`](../backend/src/app/api/dashboard/new-customers/route.ts) | `GET` ويب، إ |
| [`/api/dashboard/payment-activity`](../backend/src/app/api/dashboard/payment-activity/route.ts) | `GET` ويب، إ |
| [`/api/dashboard/revenue-trend`](../backend/src/app/api/dashboard/revenue-trend/route.ts) | `GET` ويب |
| [`/api/dashboard/stats`](../backend/src/app/api/dashboard/stats/route.ts) | `GET` ويب، إ |
| [`/api/dashboard/traffic`](../backend/src/app/api/dashboard/traffic/route.ts) | `GET` — |

## `email` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/email/history`](../backend/src/app/api/email/history/route.ts) | `GET` ويب، إ |

## `evoucher` · 3

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/evoucher/order/[token]`](../backend/src/app/api/evoucher/order/%5Btoken%5D/route.ts) | `GET` ويب |
| [`/api/evoucher/profiles`](../backend/src/app/api/evoucher/profiles/route.ts) | `GET` ويب |
| [`/api/evoucher/purchase`](../backend/src/app/api/evoucher/purchase/route.ts) | `POST` ويب |

## `freeradius` · 12

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/freeradius/auth-log`](../backend/src/app/api/freeradius/auth-log/route.ts) | `GET` ويب، إ |
| [`/api/freeradius/cleanup-stale`](../backend/src/app/api/freeradius/cleanup-stale/route.ts) | `POST` ويب |
| [`/api/freeradius/config/list`](../backend/src/app/api/freeradius/config/list/route.ts) | `GET` ويب، إ |
| [`/api/freeradius/config/read`](../backend/src/app/api/freeradius/config/read/route.ts) | `POST` ويب، إ |
| [`/api/freeradius/config/save`](../backend/src/app/api/freeradius/config/save/route.ts) | `POST` ويب، إ |
| [`/api/freeradius/logs`](../backend/src/app/api/freeradius/logs/route.ts) | `GET` ويب، إ |
| [`/api/freeradius/radcheck`](../backend/src/app/api/freeradius/radcheck/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`POST` ويب |
| [`/api/freeradius/radtest`](../backend/src/app/api/freeradius/radtest/route.ts) | `POST` ويب، إ |
| [`/api/freeradius/restart`](../backend/src/app/api/freeradius/restart/route.ts) | `POST` ويب |
| [`/api/freeradius/start`](../backend/src/app/api/freeradius/start/route.ts) | `POST` ويب |
| [`/api/freeradius/status`](../backend/src/app/api/freeradius/status/route.ts) | `GET` ويب، إ |
| [`/api/freeradius/stop`](../backend/src/app/api/freeradius/stop/route.ts) | `POST` ويب |

## `hadramout-health` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/hadramout-health`](../frontend/src/app/api/hadramout-health/route.ts) | `GET` — |

## `health` · 2

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/health`](../backend/src/app/api/health/route.ts) | `GET` ويب |
| [`/api/health/health`](../backend/src/app/api/health/health/route.ts) | `GET` — |

## `hotspot` · 25

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/hotspot/agent-report`](../backend/src/app/api/hotspot/agent-report/route.ts) | `GET` ويب، إ |
| [`/api/hotspot/agents`](../backend/src/app/api/hotspot/agents/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`POST` —<br>`PUT` ويب، إ |
| [`/api/hotspot/agents/[id]/history`](../backend/src/app/api/hotspot/agents/%5Bid%5D/history/route.ts) | `GET` ويب، إ |
| [`/api/hotspot/agents/balance`](../backend/src/app/api/hotspot/agents/balance/route.ts) | `POST` ويب، إ |
| [`/api/hotspot/profiles`](../backend/src/app/api/hotspot/profiles/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`POST` إ<br>`PUT` إ |
| [`/api/hotspot/profiles/sync`](../backend/src/app/api/hotspot/profiles/sync/route.ts) | `POST` ويب |
| [`/api/hotspot/rekap-voucher`](../backend/src/app/api/hotspot/rekap-voucher/route.ts) | `GET` ويب، إ |
| [`/api/hotspot/rekap-voucher/export`](../backend/src/app/api/hotspot/rekap-voucher/export/route.ts) | `GET` — |
| [`/api/hotspot/voucher`](../backend/src/app/api/hotspot/voucher/route.ts) | `DELETE` ويب، إ<br>`GET` ويب، إ<br>`PATCH` ويب، إ<br>`POST` — |
| [`/api/hotspot/voucher/[id]`](../backend/src/app/api/hotspot/voucher/%5Bid%5D/route.ts) | `GET` رصيد الكرت للموظف المخوّل ضمن الشبكة المالكة<br>`DELETE` ويب<br>`POST` — |
| [`/api/hotspot/voucher/bulk`](../backend/src/app/api/hotspot/voucher/bulk/route.ts) | `GET` ويب، إ<br>`POST` توافق CSV |
| [`/api/hotspot/voucher/bulk-delete`](../backend/src/app/api/hotspot/voucher/bulk-delete/route.ts) | `POST` — |
| [`/api/hotspot/voucher/cleanup-mikrotik`](../backend/src/app/api/hotspot/voucher/cleanup-mikrotik/route.ts) | `POST` — |
| [`/api/hotspot/voucher/delete-expired`](../backend/src/app/api/hotspot/voucher/delete-expired/route.ts) | `POST` — |
| [`/api/hotspot/voucher/delete-expired/scoped`](../backend/src/app/api/hotspot/voucher/delete-expired/scoped/route.ts) | `POST` — |
| [`/api/hotspot/voucher/delete-multiple`](../backend/src/app/api/hotspot/voucher/delete-multiple/route.ts) | `POST` ويب، إ |
| [`/api/hotspot/voucher/export`](../backend/src/app/api/hotspot/voucher/export/route.ts) | `GET` — |
| [`/api/hotspot/voucher/import`](../backend/src/app/api/hotspot/voucher/import/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/hotspot/voucher/issue/part`](../backend/src/app/api/hotspot/voucher/issue/part/route.ts) | `POST` ويب، إ |
| [`/api/hotspot/voucher/print-html`](../backend/src/app/api/hotspot/voucher/print-html/route.ts) | `POST` إ |
| [`/api/hotspot/voucher/print-jobs`](../backend/src/app/api/hotspot/voucher/print-jobs/route.ts) | `GET` —<br>`POST` — |
| [`/api/hotspot/voucher/print-jobs/[id]`](../backend/src/app/api/hotspot/voucher/print-jobs/%5Bid%5D/route.ts) | `GET` —<br>`PATCH` — |
| [`/api/hotspot/voucher/resync`](../backend/src/app/api/hotspot/voucher/resync/route.ts) | `POST` — |
| [`/api/hotspot/voucher/send-whatsapp`](../backend/src/app/api/hotspot/voucher/send-whatsapp/route.ts) | `POST` ويب، إ |
| [`/api/hotspot/voucher/sync-status`](../backend/src/app/api/hotspot/voucher/sync-status/route.ts) | `POST` — |
| [`/api/hotspot/vouchers/validate`](../backend/src/app/api/hotspot/vouchers/validate/route.ts) | `POST` — |

## `invoices` · 10

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/invoices`](../backend/src/app/api/invoices/route.ts) | `DELETE` —<br>`GET` ويب، إ<br>`POST` إ<br>`PUT` ويب، إ |
| [`/api/invoices/[id]/pdf`](../backend/src/app/api/invoices/%5Bid%5D/pdf/route.ts) | `GET` ويب، ع |
| [`/api/invoices/by-token/[token]`](../backend/src/app/api/invoices/by-token/%5Btoken%5D/route.ts) | `GET` ويب |
| [`/api/invoices/check`](../backend/src/app/api/invoices/check/route.ts) | `GET` ويب |
| [`/api/invoices/counts`](../backend/src/app/api/invoices/counts/route.ts) | `GET` ويب |
| [`/api/invoices/export`](../backend/src/app/api/invoices/export/route.ts) | `GET` — |
| [`/api/invoices/generate`](../backend/src/app/api/invoices/generate/route.ts) | `POST` ويب، إ |
| [`/api/invoices/reverse-cash-topup`](../backend/src/app/api/invoices/reverse-cash-topup/route.ts) | `POST` ويب |
| [`/api/invoices/send-reminder`](../backend/src/app/api/invoices/send-reminder/route.ts) | `POST` ويب، إ |
| [`/api/invoices/send-reminders-bulk`](../backend/src/app/api/invoices/send-reminders-bulk/route.ts) | `POST` — |

## `keuangan` · 7

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/keuangan/categories`](../backend/src/app/api/keuangan/categories/route.ts) | `DELETE` —<br>`GET` ويب، إ<br>`POST` ويب<br>`PUT` — |
| [`/api/keuangan/expenses`](../backend/src/app/api/keuangan/expenses/route.ts) | `GET` إ<br>`POST` إ |
| [`/api/keuangan/export`](../backend/src/app/api/keuangan/export/route.ts) | `GET` — |
| [`/api/keuangan/kewajiban`](../backend/src/app/api/keuangan/kewajiban/route.ts) | `GET` — |
| [`/api/keuangan/kewajiban/adjustments`](../backend/src/app/api/keuangan/kewajiban/adjustments/route.ts) | `DELETE` —<br>`POST` — |
| [`/api/keuangan/kewajiban/settings`](../backend/src/app/api/keuangan/kewajiban/settings/route.ts) | `PUT` — |
| [`/api/keuangan/transactions`](../backend/src/app/api/keuangan/transactions/route.ts) | `DELETE` ويب، إ<br>`GET` ويب<br>`POST` ويب، إ<br>`PUT` ويب، إ |

## `manual-payments` · 2

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/manual-payments`](../backend/src/app/api/manual-payments/route.ts) | `GET` ويب، إ<br>`POST` ويب |
| [`/api/manual-payments/[id]`](../backend/src/app/api/manual-payments/%5Bid%5D/route.ts) | `DELETE` —<br>`GET` —<br>`PATCH` ويب، إ |

## `network` · 37

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/network/auto-connect`](../backend/src/app/api/network/auto-connect/route.ts) | `POST` — |
| [`/api/network/cables`](../backend/src/app/api/network/cables/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/network/cables/[id]`](../backend/src/app/api/network/cables/%5Bid%5D/route.ts) | `DELETE` —<br>`GET` —<br>`PUT` — |
| [`/api/network/connections`](../backend/src/app/api/network/connections/route.ts) | `DELETE` —<br>`GET` ويب |
| [`/api/network/cores`](../backend/src/app/api/network/cores/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/network/customers/assign`](../backend/src/app/api/network/customers/assign/route.ts) | `DELETE` ويب<br>`GET` ويب<br>`POST` ويب<br>`PUT` ويب |
| [`/api/network/impact`](../backend/src/app/api/network/impact/route.ts) | `GET` — |
| [`/api/network/nodes`](../backend/src/app/api/network/nodes/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/network/nodes/[id]`](../backend/src/app/api/network/nodes/%5Bid%5D/route.ts) | `DELETE` —<br>`GET` —<br>`PUT` — |
| [`/api/network/quality`](../backend/src/app/api/network/quality/route.ts) | `GET` — |
| [`/api/network/routers`](../backend/src/app/api/network/routers/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`POST` ويب، إ<br>`PUT` ويب، إ |
| [`/api/network/routers/[id]/detect-public-ip`](../backend/src/app/api/network/routers/%5Bid%5D/detect-public-ip/route.ts) | `POST` — |
| [`/api/network/routers/[id]/diagnostics`](../backend/src/app/api/network/routers/%5Bid%5D/diagnostics/route.ts) | `GET` ويب |
| [`/api/network/routers/[id]/interfaces`](../backend/src/app/api/network/routers/%5Bid%5D/interfaces/route.ts) | `GET` — |
| [`/api/network/routers/[id]/setup-isolir`](../backend/src/app/api/network/routers/%5Bid%5D/setup-isolir/route.ts) | `POST` — |
| [`/api/network/routers/[id]/setup-radius`](../backend/src/app/api/network/routers/%5Bid%5D/setup-radius/route.ts) | `POST` ويب |
| [`/api/network/routers/[id]/uplinks`](../backend/src/app/api/network/routers/%5Bid%5D/uplinks/route.ts) | `DELETE` —<br>`GET` —<br>`POST` —<br>`PUT` — |
| [`/api/network/routers/status`](../backend/src/app/api/network/routers/status/route.ts) | `POST` ويب، إ |
| [`/api/network/routers/test`](../backend/src/app/api/network/routers/test/route.ts) | `POST` ويب |
| [`/api/network/routers/test-gateway`](../backend/src/app/api/network/routers/test-gateway/route.ts) | `POST` ويب، إ |
| [`/api/network/servers`](../backend/src/app/api/network/servers/route.ts) | `DELETE` —<br>`GET` إ<br>`POST` —<br>`PUT` — |
| [`/api/network/splices`](../backend/src/app/api/network/splices/route.ts) | `DELETE` —<br>`GET` ويب<br>`POST` ويب<br>`PUT` — |
| [`/api/network/splices/[id]`](../backend/src/app/api/network/splices/%5Bid%5D/route.ts) | `DELETE` ويب<br>`GET` — |
| [`/api/network/starlink`](../backend/src/app/api/network/starlink/route.ts) | `GET` —<br>`PATCH` —<br>`POST` —<br>`PUT` — |
| [`/api/network/trace`](../backend/src/app/api/network/trace/route.ts) | `GET` — |
| [`/api/network/vpn-client`](../backend/src/app/api/network/vpn-client/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`PATCH` ويب، إ<br>`POST` ويب، إ<br>`PUT` ويب، إ |
| [`/api/network/vpn-routing`](../backend/src/app/api/network/vpn-routing/route.ts) | `POST` ويب، إ |
| [`/api/network/vpn-server`](../backend/src/app/api/network/vpn-server/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`POST` ويب<br>`PUT` ويب |
| [`/api/network/vpn-server/l2tp-control`](../backend/src/app/api/network/vpn-server/l2tp-control/route.ts) | `POST` ويب |
| [`/api/network/vpn-server/pptp-control`](../backend/src/app/api/network/vpn-server/pptp-control/route.ts) | `POST` ويب |
| [`/api/network/vpn-server/setup`](../backend/src/app/api/network/vpn-server/setup/route.ts) | `POST` إ |
| [`/api/network/vpn-server/sstp-control`](../backend/src/app/api/network/vpn-server/sstp-control/route.ts) | `POST` — |
| [`/api/network/vpn-server/test`](../backend/src/app/api/network/vpn-server/test/route.ts) | `POST` ويب، إ |
| [`/api/network/vps-info`](../backend/src/app/api/network/vps-info/route.ts) | `GET` — |
| [`/api/network/vps-l2tp-info`](../backend/src/app/api/network/vps-l2tp-info/route.ts) | `GET` ويب |
| [`/api/network/vps-l2tp-peer`](../backend/src/app/api/network/vps-l2tp-peer/route.ts) | `GET` —<br>`PATCH` ويب<br>`POST` ويب، إ |
| [`/api/network/vps-wg-peer`](../backend/src/app/api/network/vps-wg-peer/route.ts) | `GET` ويب<br>`PATCH` ويب<br>`POST` ويب، إ |

## `notifications` · 2

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/notifications`](../backend/src/app/api/notifications/route.ts) | `DELETE` ويب، إ<br>`GET` ويب، إ<br>`PUT` ويب، إ |
| [`/api/notifications/generate`](../backend/src/app/api/notifications/generate/route.ts) | `POST` — |

## `pay` · 2

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/pay/[token]`](../backend/src/app/api/pay/%5Btoken%5D/route.ts) | `GET` — |
| [`/api/pay/manual`](../backend/src/app/api/pay/manual/route.ts) | `GET` ويب |

## `payment-gateway` · 5

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/payment-gateway/config`](../backend/src/app/api/payment-gateway/config/route.ts) | `GET` إ<br>`POST` إ |
| [`/api/payment-gateway/qris-mandiri`](../backend/src/app/api/payment-gateway/qris-mandiri/route.ts) | `DELETE` —<br>`GET` —<br>`POST` —<br>`PUT` — |
| [`/api/payment-gateway/qris-mandiri/unmatched`](../backend/src/app/api/payment-gateway/qris-mandiri/unmatched/route.ts) | `GET` ويب |
| [`/api/payment-gateway/qris-mandiri/unmatched/[id]`](../backend/src/app/api/payment-gateway/qris-mandiri/unmatched/%5Bid%5D/route.ts) | `POST` ويب |
| [`/api/payment-gateway/webhook-logs`](../backend/src/app/api/payment-gateway/webhook-logs/route.ts) | `GET` إ |

## `payment` · 7

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/payment/check-order`](../backend/src/app/api/payment/check-order/route.ts) | `GET` ويب |
| [`/api/payment/create`](../backend/src/app/api/payment/create/route.ts) | `GET` —<br>`POST` ويب، ع |
| [`/api/payment/duitku-methods`](../backend/src/app/api/payment/duitku-methods/route.ts) | `GET` ويب<br>`POST` — |
| [`/api/payment/qris-notify`](../backend/src/app/api/payment/qris-notify/route.ts) | `GET` —<br>`POST` — |
| [`/api/payment/qris-status`](../backend/src/app/api/payment/qris-status/route.ts) | `GET` ويب، ع |
| [`/api/payment/qris-test`](../backend/src/app/api/payment/qris-test/route.ts) | `POST` — |
| [`/api/payment/webhook`](../backend/src/app/api/payment/webhook/route.ts) | `GET` —<br>`POST` — |

## `permissions` · 3

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/permissions`](../backend/src/app/api/permissions/route.ts) | `GET` ويب، إ |
| [`/api/permissions/role-templates`](../backend/src/app/api/permissions/role-templates/route.ts) | `GET` ويب، إ |
| [`/api/permissions/role/[role]`](../backend/src/app/api/permissions/role/%5Brole%5D/route.ts) | `GET` — |

## `pppoe` · 34

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/pppoe/approvals`](../backend/src/app/api/pppoe/approvals/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/pppoe/areas`](../backend/src/app/api/pppoe/areas/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`POST` ويب<br>`PUT` ويب |
| [`/api/pppoe/customers`](../backend/src/app/api/pppoe/customers/route.ts) | `DELETE` —<br>`GET` —<br>`POST` —<br>`PUT` — |
| [`/api/pppoe/customers/bulk`](../backend/src/app/api/pppoe/customers/bulk/route.ts) | `GET` —<br>`POST` — |
| [`/api/pppoe/customers/export`](../backend/src/app/api/pppoe/customers/export/route.ts) | `GET` — |
| [`/api/pppoe/installers`](../backend/src/app/api/pppoe/installers/route.ts) | `GET` ويب، إ<br>`POST` ويب |
| [`/api/pppoe/installers/[id]`](../backend/src/app/api/pppoe/installers/%5Bid%5D/route.ts) | `PATCH` ويب، إ |
| [`/api/pppoe/installers/import-technicians`](../backend/src/app/api/pppoe/installers/import-technicians/route.ts) | `GET` ويب<br>`POST` ويب، إ |
| [`/api/pppoe/profiles`](../backend/src/app/api/pppoe/profiles/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`POST` ويب، إ<br>`PUT` ويب، إ |
| [`/api/pppoe/profiles/sync-mikrotik`](../backend/src/app/api/pppoe/profiles/sync-mikrotik/route.ts) | `GET` ويب<br>`POST` ويب، إ<br>`PUT` ويب |
| [`/api/pppoe/profiles/sync-radius`](../backend/src/app/api/pppoe/profiles/sync-radius/route.ts) | `POST` ويب |
| [`/api/pppoe/users`](../backend/src/app/api/pppoe/users/route.ts) | `DELETE` ويب، إ<br>`GET` ويب، إ<br>`POST` ويب، إ<br>`PUT` ويب، إ |
| [`/api/pppoe/users/[id]`](../backend/src/app/api/pppoe/users/%5Bid%5D/route.ts) | `GET` ويب، إ<br>`PUT` ويب |
| [`/api/pppoe/users/[id]/activity`](../backend/src/app/api/pppoe/users/%5Bid%5D/activity/route.ts) | `GET` ويب، إ |
| [`/api/pppoe/users/[id]/addons`](../backend/src/app/api/pppoe/users/%5Bid%5D/addons/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/pppoe/users/[id]/extend`](../backend/src/app/api/pppoe/users/%5Bid%5D/extend/route.ts) | `POST` ويب، إ |
| [`/api/pppoe/users/[id]/mark-paid`](../backend/src/app/api/pppoe/users/%5Bid%5D/mark-paid/route.ts) | `POST` ويب، إ |
| [`/api/pppoe/users/[id]/promise`](../backend/src/app/api/pppoe/users/%5Bid%5D/promise/route.ts) | `DELETE` ويب، إ<br>`GET` ويب<br>`POST` ويب، إ |
| [`/api/pppoe/users/[id]/sync-radius`](../backend/src/app/api/pppoe/users/%5Bid%5D/sync-radius/route.ts) | `POST` ويب، إ |
| [`/api/pppoe/users/bulk`](../backend/src/app/api/pppoe/users/bulk/route.ts) | `GET` —<br>`POST` ويب |
| [`/api/pppoe/users/bulk-migrate-radius`](../backend/src/app/api/pppoe/users/bulk-migrate-radius/route.ts) | `POST` ويب، إ |
| [`/api/pppoe/users/bulk-status`](../backend/src/app/api/pppoe/users/bulk-status/route.ts) | `PUT` ويب، إ |
| [`/api/pppoe/users/bulk-sync-radius`](../backend/src/app/api/pppoe/users/bulk-sync-radius/route.ts) | `POST` ويب، إ |
| [`/api/pppoe/users/bulk-update`](../backend/src/app/api/pppoe/users/bulk-update/route.ts) | `PUT` ويب، إ |
| [`/api/pppoe/users/check-contact`](../backend/src/app/api/pppoe/users/check-contact/route.ts) | `POST` — |
| [`/api/pppoe/users/check-isolation`](../backend/src/app/api/pppoe/users/check-isolation/route.ts) | `GET` ويب |
| [`/api/pppoe/users/export`](../backend/src/app/api/pppoe/users/export/route.ts) | `GET` ويب |
| [`/api/pppoe/users/migrate-local-auth`](../backend/src/app/api/pppoe/users/migrate-local-auth/route.ts) | `POST` — |
| [`/api/pppoe/users/online-status`](../backend/src/app/api/pppoe/users/online-status/route.ts) | `GET` ويب، إ |
| [`/api/pppoe/users/send-notification`](../backend/src/app/api/pppoe/users/send-notification/route.ts) | `POST` ويب، إ |
| [`/api/pppoe/users/status`](../backend/src/app/api/pppoe/users/status/route.ts) | `PUT` ويب، إ |
| [`/api/pppoe/users/sync-audit`](../backend/src/app/api/pppoe/users/sync-audit/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/pppoe/users/sync-check`](../backend/src/app/api/pppoe/users/sync-check/route.ts) | `GET` —<br>`POST` — |
| [`/api/pppoe/users/sync-mikrotik`](../backend/src/app/api/pppoe/users/sync-mikrotik/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |

## `public` · 10

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/public/apk-releases`](../backend/src/app/api/public/apk-releases/route.ts) | `GET` ويب، إ، و، ح، ع، ف |
| [`/api/public/areas`](../backend/src/app/api/public/areas/route.ts) | `GET` ويب |
| [`/api/public/company`](../backend/src/app/api/public/company/route.ts) | `GET` ويب، ع |
| [`/api/public/mobile-connection`](../backend/src/app/api/public/mobile-connection/route.ts) | `GET` — |
| [`/api/public/payment-gateways`](../backend/src/app/api/public/payment-gateways/route.ts) | `GET` ويب، ع |
| [`/api/public/profiles`](../backend/src/app/api/public/profiles/route.ts) | `GET` ويب، ع |
| [`/api/public/promo-banners`](../backend/src/app/api/public/promo-banners/route.ts) | `GET` ويب، و، ع |
| [`/api/public/push-config`](../backend/src/app/api/public/push-config/route.ts) | `GET` إ، و، ح، ع، ف |
| [`/api/public/stats`](../backend/src/app/api/public/stats/route.ts) | `GET` — |
| [`/api/public/upload-registration`](../backend/src/app/api/public/upload-registration/route.ts) | `POST` ويب |

## `push` · 12

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/push/admin-subscribe`](../backend/src/app/api/push/admin-subscribe/route.ts) | `POST` — |
| [`/api/push/admin-unsubscribe`](../backend/src/app/api/push/admin-unsubscribe/route.ts) | `POST` — |
| [`/api/push/agent-subscribe`](../backend/src/app/api/push/agent-subscribe/route.ts) | `POST` — |
| [`/api/push/agent-unsubscribe`](../backend/src/app/api/push/agent-unsubscribe/route.ts) | `POST` — |
| [`/api/push/collector-subscribe`](../backend/src/app/api/push/collector-subscribe/route.ts) | `POST` ويب |
| [`/api/push/collector-unsubscribe`](../backend/src/app/api/push/collector-unsubscribe/route.ts) | `POST` ويب |
| [`/api/push/send`](../backend/src/app/api/push/send/route.ts) | `GET` ويب<br>`POST` ويب |
| [`/api/push/subscribe`](../backend/src/app/api/push/subscribe/route.ts) | `POST` — |
| [`/api/push/technician-subscribe`](../backend/src/app/api/push/technician-subscribe/route.ts) | `POST` — |
| [`/api/push/technician-unsubscribe`](../backend/src/app/api/push/technician-unsubscribe/route.ts) | `POST` — |
| [`/api/push/unsubscribe`](../backend/src/app/api/push/unsubscribe/route.ts) | `POST` — |
| [`/api/push/vapid-public-key`](../backend/src/app/api/push/vapid-public-key/route.ts) | `GET` ويب |

## `pwa` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/pwa/icon`](../backend/src/app/api/pwa/icon/route.ts) | `GET` — |

## `radius` · 6

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/radius/accounting`](../backend/src/app/api/radius/accounting/route.ts) | `POST` — |
| [`/api/radius/authorize`](../backend/src/app/api/radius/authorize/route.ts) | `POST` — |
| [`/api/radius/coa`](../backend/src/app/api/radius/coa/route.ts) | `GET` —<br>`POST` — |
| [`/api/radius/connection-status`](../backend/src/app/api/radius/connection-status/route.ts) | `GET` ويب |
| [`/api/radius/field-check`](../backend/src/app/api/radius/field-check/route.ts) | `GET` ويب |
| [`/api/radius/post-auth`](../backend/src/app/api/radius/post-auth/route.ts) | `POST` — |

## `registrations` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/registrations`](../backend/src/app/api/registrations/route.ts) | `POST` ويب |

## `sessions` · 5

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/sessions`](../backend/src/app/api/sessions/route.ts) | `GET` ويب، إ |
| [`/api/sessions/disconnect`](../backend/src/app/api/sessions/disconnect/route.ts) | `POST` ويب، إ |
| [`/api/sessions/export`](../backend/src/app/api/sessions/export/route.ts) | `GET` ويب |
| [`/api/sessions/realtime`](../backend/src/app/api/sessions/realtime/route.ts) | `GET` — |
| [`/api/sessions/sync`](../backend/src/app/api/sessions/sync/route.ts) | `POST` ويب، إ |

## `settings` · 13

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/settings/company`](../backend/src/app/api/settings/company/route.ts) | `GET` — |
| [`/api/settings/email`](../backend/src/app/api/settings/email/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/settings/email/templates`](../backend/src/app/api/settings/email/templates/route.ts) | `GET` ويب، إ<br>`POST` — |
| [`/api/settings/email/templates/[id]`](../backend/src/app/api/settings/email/templates/%5Bid%5D/route.ts) | `DELETE` —<br>`PUT` ويب |
| [`/api/settings/email/test`](../backend/src/app/api/settings/email/test/route.ts) | `POST` ويب، إ |
| [`/api/settings/isolation`](../backend/src/app/api/settings/isolation/route.ts) | `GET` ويب، إ<br>`PUT` ويب، إ |
| [`/api/settings/isolation/postpaid-mode`](../backend/src/app/api/settings/isolation/postpaid-mode/route.ts) | `GET` ويب<br>`POST` ويب |
| [`/api/settings/isolation/templates`](../backend/src/app/api/settings/isolation/templates/route.ts) | `GET` ويب، إ<br>`POST` — |
| [`/api/settings/isolation/templates/[id]`](../backend/src/app/api/settings/isolation/templates/%5Bid%5D/route.ts) | `DELETE` —<br>`GET` —<br>`PUT` ويب |
| [`/api/settings/map`](../backend/src/app/api/settings/map/route.ts) | `GET` ويب، إ<br>`PUT` إ |
| [`/api/settings/promo-banners`](../backend/src/app/api/settings/promo-banners/route.ts) | `DELETE` ويب<br>`GET` ويب، إ<br>`POST` —<br>`PUT` ويب |
| [`/api/settings/restart-services`](../backend/src/app/api/settings/restart-services/route.ts) | `GET` —<br>`POST` ويب، إ |
| [`/api/settings/timezone`](../backend/src/app/api/settings/timezone/route.ts) | `POST` — |

## `sse` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/sse/voucher-updates`](../backend/src/app/api/sse/voucher-updates/route.ts) | `GET` — |

## `system` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/system/radius`](../backend/src/app/api/system/radius/route.ts) | `GET` ويب<br>`POST` ويب |

## `technician` · 16

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/technician/auth/login`](../backend/src/app/api/technician/auth/login/route.ts) | `POST` ويب، ف |
| [`/api/technician/auth/logout`](../backend/src/app/api/technician/auth/logout/route.ts) | `POST` ويب، ف |
| [`/api/technician/auth/session`](../backend/src/app/api/technician/auth/session/route.ts) | `GET` ويب، ف |
| [`/api/technician/customers`](../backend/src/app/api/technician/customers/route.ts) | `GET` ويب، ف |
| [`/api/technician/customers/[id]/location`](../backend/src/app/api/technician/customers/%5Bid%5D/location/route.ts) | `PATCH` — |
| [`/api/technician/customers/create`](../backend/src/app/api/technician/customers/create/route.ts) | `POST` ويب، ف |
| [`/api/technician/form-data`](../backend/src/app/api/technician/form-data/route.ts) | `GET` ويب، ف |
| [`/api/technician/isolated`](../backend/src/app/api/technician/isolated/route.ts) | `GET` ويب |
| [`/api/technician/monitor`](../backend/src/app/api/technician/monitor/route.ts) | `GET` ويب، ف |
| [`/api/technician/notifications`](../backend/src/app/api/technician/notifications/route.ts) | `GET` ويب، ف |
| [`/api/technician/offline`](../backend/src/app/api/technician/offline/route.ts) | `GET` ويب |
| [`/api/technician/profile`](../backend/src/app/api/technician/profile/route.ts) | `GET` ويب، ف<br>`PUT` ويب، ف |
| [`/api/technician/push-token`](../backend/src/app/api/technician/push-token/route.ts) | `DELETE` ف<br>`POST` ف |
| [`/api/technician/sessions`](../backend/src/app/api/technician/sessions/route.ts) | `GET` ويب |
| [`/api/technician/tickets`](../backend/src/app/api/technician/tickets/route.ts) | `GET` ويب، ف<br>`PATCH` ويب، ف |
| [`/api/technician/upload`](../backend/src/app/api/technician/upload/route.ts) | `POST` ويب |

## `telegram` · 8

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/telegram/backup-status`](../backend/src/app/api/telegram/backup-status/route.ts) | `GET` ويب |
| [`/api/telegram/bot-settings`](../backend/src/app/api/telegram/bot-settings/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ<br>`PUT` ويب، إ |
| [`/api/telegram/send-backup`](../backend/src/app/api/telegram/send-backup/route.ts) | `POST` — |
| [`/api/telegram/send-health`](../backend/src/app/api/telegram/send-health/route.ts) | `POST` — |
| [`/api/telegram/settings`](../backend/src/app/api/telegram/settings/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/telegram/test`](../backend/src/app/api/telegram/test/route.ts) | `POST` ويب، إ |
| [`/api/telegram/test-backup`](../backend/src/app/api/telegram/test-backup/route.ts) | `POST` ويب، إ |
| [`/api/telegram/webhook`](../backend/src/app/api/telegram/webhook/route.ts) | `GET` —<br>`POST` — |

## `tickets` · 7

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/tickets`](../backend/src/app/api/tickets/route.ts) | `DELETE` إ<br>`GET` ويب، إ، ع<br>`POST` ويب<br>`PUT` ويب، إ |
| [`/api/tickets/categories`](../backend/src/app/api/tickets/categories/route.ts) | `DELETE` ويب<br>`GET` ويب، إ، و، ع<br>`POST` —<br>`PUT` — |
| [`/api/tickets/dispatch`](../backend/src/app/api/tickets/dispatch/route.ts) | `DELETE` —<br>`GET` —<br>`POST` ويب، إ<br>`PUT` — |
| [`/api/tickets/dispatch-data`](../backend/src/app/api/tickets/dispatch-data/route.ts) | `GET` ويب |
| [`/api/tickets/messages`](../backend/src/app/api/tickets/messages/route.ts) | `DELETE` —<br>`GET` ويب، إ، ع<br>`POST` ويب، إ، ع |
| [`/api/tickets/stats`](../backend/src/app/api/tickets/stats/route.ts) | `GET` ويب |
| [`/api/tickets/upload`](../backend/src/app/api/tickets/upload/route.ts) | `POST` ويب |

## `tracking` · 4

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/tracking/break`](../backend/src/app/api/tracking/break/route.ts) | `POST` ح، ف |
| [`/api/tracking/consent`](../backend/src/app/api/tracking/consent/route.ts) | `DELETE` ف<br>`POST` ح، ف |
| [`/api/tracking/ping`](../backend/src/app/api/tracking/ping/route.ts) | `POST` ح، ف |
| [`/api/tracking/status`](../backend/src/app/api/tracking/status/route.ts) | `GET` ح، ف |

## `upload` · 4

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/upload/banner`](../backend/src/app/api/upload/banner/route.ts) | `POST` ويب |
| [`/api/upload/logo`](../backend/src/app/api/upload/logo/route.ts) | `POST` ويب |
| [`/api/upload/payment-proof`](../backend/src/app/api/upload/payment-proof/route.ts) | `POST` ويب |
| [`/api/upload/pppoe-customer`](../backend/src/app/api/upload/pppoe-customer/route.ts) | `POST` ويب |

## `uploads` · 2

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/uploads/banners/[filename]`](../backend/src/app/api/uploads/banners/%5Bfilename%5D/route.ts) | `GET` — |
| [`/api/uploads/logos/[filename]`](../backend/src/app/api/uploads/logos/%5Bfilename%5D/route.ts) | `GET` — |

## `users` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/users/list`](../backend/src/app/api/users/list/route.ts) | `GET` ويب، إ |

## `voucher-designs` · 1

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/voucher-designs/validate`](../backend/src/app/api/voucher-designs/validate/route.ts) | `POST` ويب |

## `voucher-templates` · 3

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/voucher-templates`](../backend/src/app/api/voucher-templates/route.ts) | `GET` ويب، إ<br>`POST` ويب، إ |
| [`/api/voucher-templates/[id]`](../backend/src/app/api/voucher-templates/%5Bid%5D/route.ts) | `DELETE` ويب<br>`GET` —<br>`PUT` إ |
| [`/api/voucher-templates/presets`](../backend/src/app/api/voucher-templates/presets/route.ts) | `GET` ويب، إ<br>`POST` ويب |

## `whatsapp` · 14

| المسار | الفعل ومصدر الاستدعاء المباشر |
|---|---|
| [`/api/whatsapp/broadcast`](../backend/src/app/api/whatsapp/broadcast/route.ts) | `POST` ويب، إ |
| [`/api/whatsapp/broadcast-invoice`](../backend/src/app/api/whatsapp/broadcast-invoice/route.ts) | `POST` ويب، إ |
| [`/api/whatsapp/history`](../backend/src/app/api/whatsapp/history/route.ts) | `GET` ويب، إ |
| [`/api/whatsapp/providers`](../backend/src/app/api/whatsapp/providers/route.ts) | `GET` ويب، إ<br>`POST` — |
| [`/api/whatsapp/providers/[id]`](../backend/src/app/api/whatsapp/providers/%5Bid%5D/route.ts) | `DELETE` ويب<br>`PUT` ويب |
| [`/api/whatsapp/providers/[id]/qr`](../backend/src/app/api/whatsapp/providers/%5Bid%5D/qr/route.ts) | `GET` — |
| [`/api/whatsapp/providers/[id]/restart`](../backend/src/app/api/whatsapp/providers/%5Bid%5D/restart/route.ts) | `POST` ويب |
| [`/api/whatsapp/providers/[id]/status`](../backend/src/app/api/whatsapp/providers/%5Bid%5D/status/route.ts) | `GET` ويب، إ |
| [`/api/whatsapp/providers/[id]/test`](../backend/src/app/api/whatsapp/providers/%5Bid%5D/test/route.ts) | `POST` إ |
| [`/api/whatsapp/reminder-settings`](../backend/src/app/api/whatsapp/reminder-settings/route.ts) | `GET` ويب، إ<br>`PUT` ويب، إ |
| [`/api/whatsapp/send`](../backend/src/app/api/whatsapp/send/route.ts) | `POST` ويب، إ |
| [`/api/whatsapp/templates`](../backend/src/app/api/whatsapp/templates/route.ts) | `GET` ويب، إ<br>`POST` — |
| [`/api/whatsapp/templates/[id]`](../backend/src/app/api/whatsapp/templates/%5Bid%5D/route.ts) | `DELETE` —<br>`PUT` ويب، إ |
| [`/api/whatsapp/webhook`](../backend/src/app/api/whatsapp/webhook/route.ts) | `GET` —<br>`POST` — |

## ملحق إغلاق التدقيق 01 · استكمال صفوف الفهرس

تضمّ الجداول التاريخية 467 مسارًا و692 زوجًا من الفعل والمسار. تُكمل الصفوف التالية ما ورد بعضه في ملاحظات التحديث دون صف مستقل. لا يلزم حذف أي صف سابق أو تغيير أفعال مسار سابق. يشمل [فحص التطابق](../frontend/scripts/phase01-census.test.mjs) مسارات `/api/` في التطبيقين، ومنها التصدير باسم مستعار أو من ملف آخر. لا يحتسب الأفعال التي قد يولّدها إطار التشغيل ضمنيًا ولا طلبات ملفات تعريف تطبيق الويب.

| المسار | الأفعال المصدّرة ونطاقها |
|---|---|
| [`/api/hotspot/profiles/impact`](../backend/src/app/api/hotspot/profiles/impact/route.ts) | `GET` معاينة أثر تعديل الباقة |
| [`/api/hotspot/voucher/access`](../backend/src/app/api/hotspot/voucher/access/route.ts) | `POST` تعليق الكرت أو استئناف الوصول |
| [`/api/hotspot/voucher/issue/pdf`](../backend/src/app/api/hotspot/voucher/issue/pdf/route.ts) | `POST` إخراج ملف دفعة الكروت |
| [`/api/keuangan/expenses/repeat`](../backend/src/app/api/keuangan/expenses/repeat/route.ts) | `POST` نسخ المصروفات |
| [`/api/network/inventory`](../backend/src/app/api/network/inventory/route.ts) | `GET` و`POST` و`PUT` و`PATCH` لجرد الشبكة |
| [`/api/pppoe/users/[id]/billing`](../backend/src/app/api/pppoe/users/%5Bid%5D/billing/route.ts) | `GET` كشف المشترك |
| [`/api/pppoe/users/[id]/password`](../backend/src/app/api/pppoe/users/%5Bid%5D/password/route.ts) | `GET` كشف فردي خاضع للتدقيق |
| [`/api/uploads/[...path]`](../backend/src/app/api/uploads/%5B...path%5D/route.ts) | `GET` قراءة المرفقات بعد التحقق من حق الوصول |

بلغ الإجمالي 475 مسارًا و703 أزواج. يتتبّع [اختبار الويب](../frontend/scripts/web-api-surface.test.mjs) مواضع استدعاء المعالجات على نحو مستقل. لا يُستدل من وجود فعل مصدّر على السماح به لكل دور أو نجاحه ميدانيًا.
