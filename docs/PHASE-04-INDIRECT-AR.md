# المرحلة الرابعة · تدقيق الاستدعاءات غير المباشرة

راجعنا 90 موضعًا في واجهة الويب على [نسخة الأساس 6e02017](https://github.com/salehbinamrat/Hadramout-RadiusPlus/tree/6e020175745d6e065f0ccd51840e87af4c937513). تُحسب الدالة التي تختار بين عدة عناوين موضعًا واحدًا. يشير رقم السطر إلى النسخة الأصلية، وتبدأ مسارات الملفات من `frontend/src/`.

| النتيجة | عدد المواضع | حدود التحقق |
|---|---:|---|
| تطابق المسار والفعل | 70 | تشمل الدالة القديمة غير الموصولة بزر في رقم 75 |
| وسيط مشترك | 12 | يأخذ العنوان من المستدعي، ويمرّر خياراته أو يستخدم GET افتراضيًا |
| إزالة | 6 | خمسة استدعاءات للألياف وتصدير قديم للكروت |
| استبدال | 2 | طباعة الكروت وتصدير القائمة مع تثبيت المرشحات |

تتبّعنا الثوابت وبناء الروابط وفروع الأفعال، ثم طابقنا كل فرع نشط مع الأفعال المصدّرة من ملفات `route.ts` في `backend/src/app` أو `frontend/src/app`. فُحص توجيه المسارات الفرعية يدويًا في [تجمّعات العناوين](../backend/src/app/api/admin/ippool/[...path]/route.ts) و[NextAuth](../frontend/src/app/api/auth/[...nextauth]/route.ts). تعرض الجداول المسارات بصيغة مختصرة دون كل معلمات المرشحات. هذه مراجعة ثابتة لعناوين الطلبات وأفعالها، وتبقى صلاحيات التشغيل وصحة البيانات والاستجابات بحاجة إلى اختبارات كل وظيفة.

## الإشعارات وفحص الخدمة وتصميم الكروت

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 1 | `hooks/usePushNotification.ts#125` | `POST /api/push/subscribe`<br>`POST /api/push/agent-subscribe`<br>`POST /api/push/admin-subscribe`<br>`POST /api/push/technician-subscribe` | مطابق |
| 2 | `hooks/usePushNotification.ts#190` | `POST /api/push/subscribe`<br>`POST /api/push/agent-subscribe`<br>`POST /api/push/admin-subscribe`<br>`POST /api/push/technician-subscribe` | مطابق |
| 3 | `hooks/usePushNotification.ts#234` | `POST /api/push/unsubscribe`<br>`POST /api/push/agent-unsubscribe`<br>`POST /api/push/admin-unsubscribe`<br>`POST /api/push/technician-unsubscribe` | مطابق |
| 4 | `lib/wait-for-services.ts#23` | `GET /api/health`<br>`GET /api/auth/csrf` | فحص صحة الخدمة وواجهة NextAuth |
| 5 | `components/hotspot/VoucherVisualEditor.tsx#132` | `GET /api/voucher-templates` | مطابق |
| 6 | `components/hotspot/VoucherVisualEditor.tsx#133` | `GET /api/hotspot/profiles` | مطابق |
| 7 | `components/hotspot/VoucherVisualEditor.tsx#339` | `POST /api/voucher-templates`<br>`PUT /api/voucher-templates/[id]` | مطابق |
| 8 | `components/hotspot/VoucherVisualEditor.tsx#398` | `DELETE /api/voucher-templates/[id]` | مطابق |

## استدعاءات الألياف القديمة

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 9 | `components/network/AddNodePanel.tsx#715` | `POST /api/network/olts`<br>`POST /api/network/otbs`<br>`POST /api/network/joint-closures`<br>`POST /api/network/odcs`<br>`POST /api/network/odps` | أزيل استدعاء الألياف غير المدعوم |
| 10 | `components/network/NetworkNodePanel.tsx#357` | `GET /api/network/olts/[id]`<br>`GET /api/network/otbs/[id]`<br>`GET /api/network/joint-closures/[id]`<br>`GET /api/network/odcs/[id]`<br>`GET /api/network/odps/[id]` | أزيل استدعاء الألياف غير المدعوم |
| 11 | `components/network/NetworkNodePanel.tsx#400` | `PUT /api/network/olts/[id]`<br>`PUT /api/network/otbs/[id]`<br>`PUT /api/network/joint-closures/[id]`<br>`PUT /api/network/odcs?id={id}`<br>`PUT /api/network/odps?id={id}` | أزيل استدعاء الألياف غير المدعوم |
| 12 | `components/network/NetworkNodePanel.tsx#442` | `DELETE /api/network/olts/[id]`<br>`DELETE /api/network/otbs/[id]`<br>`DELETE /api/network/joint-closures/[id]`<br>`DELETE /api/network/odcs?id={id}`<br>`DELETE /api/network/odps?id={id}` | أزيل استدعاء الألياف غير المدعوم |
| 13 | `components/network/SplitterSection.tsx#128` | `PUT /api/network/odcs/[id]`<br>`PUT /api/network/odps/[id]` | أزيل استدعاء الألياف غير المدعوم |

## وسطاء الطلبات في العميل والخادم

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 14 | `lib/api/client.ts#158` | `apiCall → fetch(url)` | وسيط عام يأخذ المسار والفعل من المستدعي |
| 15 | `lib/api/client.ts#209` | `apiAdmin → apiCall(path)` | وسيط عام يأخذ المسار والفعل من المستدعي |
| 16 | `lib/api/client.ts#219` | `apiCustomer → apiCall(path)` | وسيط عام يأخذ المسار والفعل من المستدعي |
| 17 | `lib/api/client.ts#229` | `apiAgent → apiCall(path)` | وسيط عام يأخذ المسار والفعل من المستدعي |
| 18 | `lib/api/client.ts#243` | `apiTechnician → apiCall(path)` | وسيط عام يأخذ المسار والفعل من المستدعي |
| 19 | `lib/api/client.ts#254` | `apiFetchAuth → apiCall(path)` | وسيط عام يأخذ المسار والفعل من المستدعي |
| 20 | `lib/api/hooks.ts#96` | `GET useApiQuery → apiCall(fullPath)` | وسيط استعلام يستقبل المسار |
| 21 | `lib/api/hooks.ts#147` | `useApiMutation → apiCall(path, method)` | وسيط عام يأخذ المسار والفعل من المستدعي |
| 22 | `lib/api/hooks.ts#168` | `GET useAdminQuery → useApiQuery(path)` | وسيط استعلام يستقبل المسار |
| 23 | `lib/api/hooks.ts#175` | `GET useCustomerQuery → useApiQuery(path)` | وسيط استعلام يستقبل المسار |
| 24 | `lib/api/hooks.ts#182` | `GET useAgentQuery → useApiQuery(path)` | وسيط استعلام يستقبل المسار |
| 25 | `lib/api/server.ts#47` | `apiFetch → fetch(buildServerUrl(path))` | وسيط عام يأخذ المسار والفعل من المستدعي |
| 26 | `lib/api/server.ts#70` | `GET /api/company/info` | مطابق |

## الفواتير وتجمّعات العناوين والحسابات

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 27 | `app/admin/invoices/page.tsx#328` | `GET /api/invoices/export?format=excel` | تصدير Excel |
| 28 | `app/admin/invoices/page.tsx#340` | `GET /api/invoices/export?format=pdf` | تصدير PDF |
| 29 | `app/admin/ippool/page.tsx#103` | `GET /api/admin/ippool` | مطابق |
| 30 | `app/admin/ippool/page.tsx#106` | `GET /api/admin/ippool/stats` | مطابق عبر معالج المسارات الفرعية في ippool |
| 31 | `app/admin/ippool/page.tsx#109` | `GET /api/admin/ippool/mappings/list` | مطابق عبر معالج المسارات الفرعية في ippool |
| 32 | `app/admin/ippool/page.tsx#120` | `GET /api/admin/ippool/[poolName]` | مطابق عبر معالج المسارات الفرعية في ippool |
| 33 | `app/admin/ippool/page.tsx#134` | `POST /api/admin/ippool` | مطابق |
| 34 | `app/admin/ippool/page.tsx#162` | `PUT /api/admin/ippool/expand` | مطابق عبر معالج المسارات الفرعية في ippool |
| 35 | `app/admin/ippool/page.tsx#187` | `DELETE /api/admin/ippool?poolName={name}` | مطابق |
| 36 | `app/admin/ippool/page.tsx#205` | `POST /api/admin/ippool/mappings` | مطابق عبر معالج المسارات الفرعية في ippool |
| 37 | `app/admin/ippool/page.tsx#226` | `DELETE /api/admin/ippool/mappings/[id]` | مطابق عبر معالج المسارات الفرعية في ippool |
| 38 | `app/admin/keuangan/page.tsx#287` | `GET /api/keuangan/transactions` | مطابق |
| 39 | `app/admin/keuangan/page.tsx#402` | `DELETE /api/keuangan/transactions?filterDelete=true` | مطابق |
| 40 | `app/admin/keuangan/page.tsx#493` | `GET /api/keuangan/export` | تصدير Excel |
| 41 | `app/admin/keuangan/page.tsx#503` | `GET /api/keuangan/export` | تصدير PDF |

## الإدارة والجلسات وبوابات السداد

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 42 | `app/admin/management/page.tsx#144` | `POST /api/admin/users`<br>`PUT /api/admin/users/[id]` | مطابق |
| 43 | `app/admin/sessions/page.tsx#196` | `GET /api/sessions/export` | مطابق |
| 44 | `app/admin/sessions/page.tsx#223` | `GET /api/sessions/export` | مطابق |
| 45 | `app/pay-manual/[token]/page.tsx#47` | `GET /api/pay/[token]` | مطابق |
| 46 | `app/payment/failed/page.tsx#32` | `GET /api/invoices/check?token={token}`<br>`GET /api/payment/check-order?orderId={id}` | مطابق |
| 47 | `app/payment/pending/page.tsx#44` | `GET /api/invoices/check?token={token}`<br>`GET /api/payment/check-order?orderId={id}` | مطابق |

## الوكلاء والكروت واستيراد الفواتير

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 48 | `app/admin/hotspot/agent/page.tsx#122` | `POST /api/hotspot/agents`<br>`PUT /api/hotspot/agents` | مطابق |
| 49 | `app/admin/hotspot/profile/page.tsx#271` | `POST /api/hotspot/profiles`<br>`PUT /api/hotspot/profiles` | مطابق |
| 50 | `app/admin/hotspot/rekap-voucher/page.tsx#150` | `GET /api/hotspot/rekap-voucher/export` | مطابق |
| 51 | `app/admin/hotspot/template/page.tsx#192` | `POST /api/voucher-templates`<br>`PUT /api/voucher-templates/[id]` | مطابق |
| 52 | `app/admin/hotspot/voucher/page.tsx#368` | `POST /api/hotspot/voucher/print-html` | استُبدلت الطباعة المباشرة بمهمات الطباعة 82–87 |
| 53 | `app/admin/hotspot/voucher/page.tsx#389` | `GET /api/hotspot/voucher/bulk?type=template` | مطابق |
| 54 | `app/admin/hotspot/voucher/page.tsx#390` | `GET /api/hotspot/voucher/bulk?type=export` | أزيل التصدير القديم غير الموصول بزر |
| 55 | `app/admin/hotspot/voucher/page.tsx#401` | `GET /api/hotspot/voucher/export` | المسار نفسه مع تثبيت المرشحات في Excel وPDF |
| 56 | `app/admin/invoices/import/page.tsx#138` | `POST /api/admin/invoices/import` | مطابق |

## الموظفون والتتبّع

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 57 | `app/admin/kepegawaian/gaji/page.tsx#80` | `POST /api/admin/payroll/periods`<br>`POST /api/admin/payroll/periods/[id]/generate`<br>`POST /api/admin/payroll/periods/[id]/approve`<br>`POST /api/admin/payroll/periods/[id]/pay`<br>`POST /api/admin/payroll/payslips/[id]` | مطابق |
| 58 | `app/admin/kepegawaian/kasbon/page.tsx#71` | `POST /api/admin/cash-advances`<br>`POST /api/admin/cash-advances/[id]/decide`<br>`POST /api/admin/cash-advances/[id]/disburse`<br>`POST /api/admin/cash-advances/[id]/cancel`<br>`POST /api/admin/cash-advances/[id]/repay` | مطابق |
| 59 | `app/admin/kepegawaian/pelacakan/page.tsx#66` | `GET /api/admin/tracking/trail` | مطابق. الاستعلام معطّل عند غياب مسار الموظف أو الحضور |
| 60 | `app/admin/kepegawaian/shift/LocationTab.tsx#75` | `POST /api/admin/work-locations`<br>`PATCH /api/admin/work-locations/[id]` | مطابق |
| 61 | `app/admin/kepegawaian/shift/ShiftTab.tsx#89` | `POST /api/admin/shifts`<br>`PATCH /api/admin/shifts/[id]` | مطابق |

## الالتزامات والمصروفات والشبكات

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 62 | `app/admin/keuangan/kewajiban/page.tsx#102` | `GET /api/keuangan/kewajiban` | مطابق |
| 63 | `app/admin/keuangan/kewajiban/page.tsx#111` | `POST /api/keuangan/kewajiban/adjustments` | مطابق |
| 64 | `app/admin/keuangan/kewajiban/page.tsx#128` | `DELETE /api/keuangan/kewajiban/adjustments?id={id}` | مطابق |
| 65 | `app/admin/keuangan/kewajiban/page.tsx#481` | `PUT /api/keuangan/kewajiban/settings` | مطابق |
| 66 | `app/admin/keuangan/pengeluaran/page.tsx#83` | `GET /api/keuangan/expenses` | مطابق |
| 67 | `app/admin/keuangan/pengeluaran/page.tsx#150` | `POST /api/keuangan/expenses` | مطابق |
| 68 | `app/admin/keuangan/pengeluaran/page.tsx#455` | `GET /api/keuangan/expenses` | مطابق |
| 69 | `app/admin/network/starlink/page.tsx#51` | `GET /api/network/starlink` | مطابق |
| 70 | `app/admin/network/starlink/page.tsx#82` | `POST /api/network/starlink`<br>`PUT /api/network/starlink` | مطابق |
| 71 | `app/admin/network/starlink/page.tsx#100` | `PATCH /api/network/starlink` | مطابق |
| 72 | `app/admin/network/vpn-server/page.tsx#723` | `POST /api/network/vpn-server/setup` | مطابق |

## المشتركون والإعدادات والمراسلة

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 73 | `app/admin/pppoe/addons/page.tsx#58` | `POST /api/addon-types`<br>`PUT /api/addon-types/[id]` | مطابق |
| 74 | `app/admin/pppoe/users/page.tsx#850` | `GET /api/pppoe/users/bulk?type=template` | مطابق |
| 75 | `app/admin/pppoe/users/page.tsx#865` | `GET /api/pppoe/users/bulk?type=export` | المسار مطابق داخل دالة قديمة لا يستدعيها زر |
| 76 | `app/admin/pppoe/users/page.tsx#877` | `GET /api/pppoe/users/export` | مطابق |
| 77 | `app/admin/sessions/pppoe/page.tsx#191` | `GET /api/sessions/export` | مطابق |
| 78 | `app/admin/settings/promo-banner/page.tsx#127` | `POST /api/settings/promo-banners`<br>`PUT /api/settings/promo-banners` | مطابق |
| 79 | `app/admin/tickets/categories/page.tsx#127` | `POST /api/tickets/categories`<br>`PUT /api/tickets/categories` | مطابق |
| 80 | `app/admin/whatsapp/providers/page.tsx#182` | `POST /api/whatsapp/providers`<br>`PUT /api/whatsapp/providers/[id]` | مطابق |
| 81 | `app/admin/whatsapp/providers/page.tsx#360` | `GET /api/whatsapp/providers/[id]/qr` | مطابق |

## مهمات الطباعة وتسجيل المشترك

| الرقم | الملف والسطر الأصلي | الفعل والوجهة | نتيجة المراجعة |
|---:|---|---|---|
| 82 | `app/admin/hotspot/voucher/_components/BatchPrintJobModal.tsx#188` | `GET /api/hotspot/voucher/print-jobs` | مطابق |
| 83 | `app/admin/hotspot/voucher/_components/BatchPrintJobModal.tsx#204` | `GET /api/hotspot/voucher/print-jobs/[id]` | مطابق |
| 84 | `app/admin/hotspot/voucher/_components/BatchPrintJobModal.tsx#253` | `POST /api/hotspot/voucher/print-jobs` | مطابق |
| 85 | `app/admin/hotspot/voucher/_components/BatchPrintJobModal.tsx#300` | `GET /api/hotspot/voucher/print-jobs/[id]?chunk={i}` | مطابق |
| 86 | `app/admin/hotspot/voucher/_components/BatchPrintJobModal.tsx#402` | `PATCH /api/hotspot/voucher/print-jobs/[id]` | مطابق |
| 87 | `app/admin/hotspot/voucher/_components/BatchPrintJobModal.tsx#858` | `GET /api/hotspot/voucher/print-jobs/[id]?download=all-csv` | مطابق |
| 88 | `app/admin/pppoe/users/new/page.tsx#94` | `POST /api/pppoe/users/check-contact` | مطابق |
| 89 | `app/admin/pppoe/users/new/page.tsx#121` | `POST /api/upload/pppoe-customer` | مطابق |
| 90 | `app/admin/pppoe/users/new/page.tsx#135` | `POST /api/upload/pppoe-customer` | مطابق |

## إعادة الحصر بعد الدمج

بعد إبعاد المواضع الثمانية المحذوفة أو المستبدلة من قائمة الأساس بقي 82 موضعًا. أضافت الشيفرة ستة مواضع، فأصبح عدد الاستدعاءات غير المباشرة 88. تُعرض هذه الإضافات منفصلة حتى تبقى أرقام الجدول قابلة للمقارنة مع نسخة الأساس.

| الملف بعد التعديل | الفعل والوجهة | التحقق |
|---|---|---|
| `lib/report-export.ts#11` | `GET /fonts/Cairo-Regular.ttf` | ملف خط محلي في `frontend/public/fonts` |
| `app/admin/hotspot/voucher/page.tsx#345` | `POST /api/hotspot/voucher/delete-expired/scoped` | معاينة المرشحات قبل التأكيد |
| `app/admin/hotspot/voucher/page.tsx#365` | `POST /api/hotspot/voucher/delete-expired/scoped` | تأكيد النطاق نفسه باستخدام معرّف المعاينة |
| `app/admin/hotspot/voucher/page.tsx#453` | `GET /api/hotspot/voucher/export` | بيانات PDF |
| `app/admin/hotspot/voucher/page.tsx#458` | `GET /api/hotspot/voucher/export` | ملف Excel |
| `app/admin/hotspot/voucher/_components/BatchPrintJobModal.tsx#320` | `PATCH /api/hotspot/voucher/print-jobs/[id]` | توثيق فتح الجزء أو تأكيد طباعته |

لا تظهر خدمة خارجية مباشرة بين هذه المواضع. قد تتصل معالجات الخادم بدورها بخدمات أخرى. يُراجع تعيين نطاق البيانات عند كل معالج. مثال ذلك [بحث الإدارة](../backend/src/app/api/admin/search/route.ts) الذي يطابق تقاطع الشبكة والفرع مع [قائمة الفواتير](../backend/src/app/api/invoices/route.ts).

## تحديث التدقيق 01 · 20 ديسمبر 2026

على [رأس الطلب 22 قبل إصلاح روابط الإدارة](https://github.com/salehbinamrat/Hadramout-RadiusPlus/tree/81ed71b5fe1f15b4398808bbd902d707e08b771b) أحصى الفاحص 93 موضعًا غير مباشر. يفسّر الجدول الانتقال من 88 إلى 93. تجمع قراءة المصروفات استدعاءين سابقين في موضع واحد، وأضيفت ستة مواضع. يبقى عدد الوجهات مختلفًا عن عدد مواضع الاستدعاء.

| موضع الواجهة | فرق العدد | الأفعال والوجهات | التحقق من الصلاحيات عند الخادم |
|---|---:|---|---|
| [المصروفات](../frontend/src/app/admin/keuangan/pengeluaran/page.tsx) · `useExpenses` | −1 | يشترك الشهر الحالي والسابق في `GET /api/keuangan/expenses` بدلًا من الموضعين 66 و68. بقي POST مستقلًا. | تشترط [القراءة](../backend/src/app/api/keuangan/expenses/route.ts) `keuangan.view` والنطاق العام. |
| [إخراج الدفعة](../frontend/src/app/admin/hotspot/voucher/page.tsx) · `openBatchPdf` | +1 | `POST /api/hotspot/voucher/issue/pdf` | يتحقق [المعالج](../backend/src/app/api/hotspot/voucher/issue/pdf/route.ts) من `vouchers.view` ويمرّر نطاق المشغّل إلى خدمة الطباعة. |
| [الجرد](../frontend/src/app/admin/network/inventory/page.tsx) · `InventoryList` و`save` | +2 | قراءة `GET /api/network/inventory` وكتابة إلى المسار نفسه بأحد الأفعال POST أو PUT أو PATCH. | يتطلب [المعالج](../backend/src/app/api/network/inventory/route.ts) `routers.view` ونطاقًا متاحًا، و`routers.manage` للكتابة. يحدد `customers.view` أهلية ربط المشترك. |
| [استئناف الخريطة](../frontend/src/app/admin/network/unified-map/map-pages.ts) · `collectMapPages` | +1 | يختار موضع واحد بين `GET /api/network/nodes` و`GET /api/customers/with-location`. | تتطلب [العقد](../backend/src/app/api/network/nodes/route.ts) `network.view` و[المواقع](../backend/src/app/api/customers/with-location/route.ts) `customers.view` مع تقييد نطاق كل مصدر. |
| [تفاصيل المشترك](../frontend/src/app/admin/pppoe/users/%5Bid%5D/page.tsx) · `profile` و`history` | +2 | `GET /api/pppoe/users/[id]` و`GET /api/pppoe/users/[id]/activity?type=sessions&limit=10` | يفحص [ملف المشترك](../backend/src/app/api/pppoe/users/%5Bid%5D/route.ts) و[النشاط](../backend/src/app/api/pppoe/users/%5Bid%5D/activity/route.ts) `customers.view` ونطاق المشترك. يلزم التحقق من نطاق الجلسة نفسها. |

### إعادة الفحص في الدفعة الثانية

شغّل `WEB_API_INVENTORY=1 node --test frontend/scripts/web-api-surface.test.mjs` من جذر المشروع لعرض الملف والسطر والدالة والتصنيف لكل موضع. يبقى عدد الاستدعاءات المباشرة منفصلًا. ينقسم مجموع الـ93 إلى ما يلي.

- يتحقق [الفاحص](../frontend/scripts/web-api-surface.test.mjs) من 23 موضعًا مغلّفًا عبر `buildUrl` أو `resolveApiUrl` ويطابق 24 اختيارًا للفعل والمسار، منها فرعا إنشاء القالب وتعديله. تحتسب هذه المواضع مرة واحدة ضمن `wrapped`.
- تمرّر 12 دالة مشتركة المسار أو الخيارات من المستدعي (`shared`). ويقرأ موضع واحد الخط المحلي (`asset`).
- بقي في الدفعة الثانية 57 موضعًا ضمن `review`، ويظهر فحصها في الدفعة الثالثة أدناه. تشمل ثوابت محلية ودوالًا مساعدة وفروعًا متغيرة. تتطلب مراجعة العنوان والفعل عند تغيّر المستدعي. وجود معالج مصدّر لا يثبت قبول الطلب أو صحة الرد.

في تجربة محلية بتغيير النص في الذاكرة فقط، مرّ مسار PDF غير الموجود قبل توسيع الاختبار. بعد التوسيع أخفق الفحص للمسار المفقود وكشف عكس فعلي POST وPUT في فرعي القالب. نجحت المصادر الأصلية.

**عزل جلسات المشترك.** أثبت [اختبار راوترين محليين](../backend/tests/subscriber-register.mariadb.lab.ts) على نسخة الأساس أن البحث باسم المشترك وحده قد يعيد جلسة من راوتره السابق. بعد الإصلاح يعتمد [استعلام التفاصيل](../backend/src/server/services/pppoe.service.ts) وسجل النشاط للمشغّل المقيّد على [عناوين جهاز النفاذ الفريدة](../backend/src/server/services/radius/access-policy.ts) قبل تطبيق حد النتائج. لا يشمل الدليل سجلات المصادقة أو مؤشر الاتصال في القائمة العامة.

## المرحلة 01 · الدفعة الثالثة · 20 ديسمبر 2026

بدأت المراجعة من [النسخة 7af37ac4](https://github.com/salehbinamrat/Hadramout-RadiusPlus/tree/7af37ac42dec972eb66fa8a0628c9a02380fdf9f). تتبّع [اختبار مسارات الويب](../frontend/scripts/web-api-surface.test.mjs) الآن 57 موضعًا في 30 ملفًا كانت تتطلّب مراجعة يدوية. يستخدم تعريف الرمز داخل ملف TypeScript لتمييز المتغيّرات المتشابهة الاسم، ويتتبع المستدعين المحليين وخيارات الفعل المتاحة لكل عنوان. عند اشتراك العنوان والفعل في شرط واحد يطابق فرعَي الإنشاء والتعديل كلًّا على حدة. يفشل الاختبار إذا تعذّر تحديد وجهة جديدة خارج الوسائط المشتركة أو إذا غاب الفعل عن المعالج.

| المجموعة | مواضع الطلب | الاختيارات مع التكرار | أزواج الفعل والمسار المتميّزة |
|---|---:|---:|---:|
| الاشتراك في الإشعارات وعودة الخدمة وبيانات الشركة | 5 | 15 | 11 |
| تصدير الفواتير والدفع اليدوي وحالة الدفع | 5 | 7 | 4 |
| مجمّعات عناوين IP | 9 | 9 | 9 |
| المعاملات والمصروفات والالتزامات والتصدير | 10 | 10 | 9 |
| إدارة المستخدمين | 1 | 2 | 2 |
| الوكلاء والباقات والقوالب والكروت والطباعة | 9 | 12 | 9 |
| الرواتب والسلف والتتبّع والمواقع والورديات | 5 | 18 | 15 |
| الجرد وستارلينك والخريطة الموحّدة | 6 | 10 | 10 |
| إضافات PPPoE وتفاصيل المشترك وسجل الجلسات | 3 | 4 | 4 |
| الإعلانات وتصنيفات التذاكر ومزوّدو واتساب | 4 | 7 | 7 |
| **المجموع** | **57** | **94** | **80** |

يبقى حصر الويب 473 مسارًا و669 موضعًا مباشرًا و93 غير مباشر. تتوزع المواضع غير المباشرة على 23 مغلّفًا و57 محلولًا و12 وسيطًا مشتركًا وملف خط محلي تحقّق الاختبار من وجوده. لم يبقَ موضع تحت `review` في هذا الحصر. كرّر [تتبّع الموظف](../frontend/src/app/admin/kepegawaian/pelacakan/page.tsx) العنوان نفسه في ثلاثة فروع، أحدها مفتاح لاستعلام غير مفعّل. يفسّر ذلك جزئيًا اختلاف عدد الاختيارات عن عدد الأزواج. لا تُجمع الأزواج الثمانون مع المسارات المباشرة لوجود تداخل محتمل.

تأكّد الاختبار من وجهتَي [تفاصيل المشترك](../frontend/src/app/admin/pppoe/users/%5Bid%5D/page.tsx) وطلب الجلسات التابع له. روجعت يدويًا فروع [توجيه مجمّعات العناوين](../backend/src/app/api/admin/ippool/%5B...path%5D/route.ts) للإحصاءات والتوسعة والربط والحذف، ووجهة فحص [جلسة NextAuth](../frontend/src/app/api/auth/%5B...nextauth%5D/route.ts). يثبت الفاحص وجود التصدير الموافق للفعل. تبقى مطابقة القيم داخل المسارات الجامعة وصحة المرشحات والصلاحيات والاستجابات من مسؤولية اختبارات التشغيل.

لإعادة الحصر شغّل `WEB_API_INVENTORY=1 node --test frontend/scripts/web-api-surface.test.mjs`. نجح فحص المصدر واختبار ربط الفروع والتعريفات المحلية. وفي تجارب منفصلة عدّلنا نسخًا في الذاكرة فقط. كشف الاختبار فقد وجهة فحص الخدمة وفقد طلب الرواتب الممرّر عبر دالة محلية، وتبديل فعلي إنشاء المستخدم وتعديله، وإضافة فعل غير متاح إلى خيارات الجرد، وتغيير مسار نشاط المشترك، وتعذّر حسم عنوان ستارلينك.
