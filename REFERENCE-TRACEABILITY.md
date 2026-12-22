# مكتبة المراجع وقرارات الإصدار 24.0.2

## 22 ديسمبر 2026 · RP-01 واستعادة العمليات

R134 · [مصدر PM2](https://github.com/Unitech/pm2) · روجعت [حزمة npm رقم 6.0.8](https://registry.npmjs.org/pm2/-/pm2-6.0.8.tgz) المستخدمة في مختبر المشروع، وترخيصها AGPL-3.0. يوضح `lib/API/Startup.js` أن الحفظ قد يتخطى قائمة فارغة، ويحدد `lib/templates/init-scripts/systemd.tpl` الحساب وآلية الاسترداد. لذلك يفحص [مساعد الجاهزية](frontend/vps-install/pm2-readiness.sh) قائمة العمليات والحالة المحفوظة ويُختبر عبر [حالات اللوحة](backend/tests/radiusplus-panel.test.mjs). لم ننسخ كود الحزمة أو نضف اعتمادًا. تعذّرت قراءة R046 من [موقع التوثيق](https://pm2.keymetrics.io/docs/usage/quick-start/) برد 403. لم يُختبر كل إصدار متاح للمثبّت العام.

## 22 ديسمبر 2026 · RP-01

رُوجع سجل النسخة 24.0.2 وقفل مصادره دون تغيير. لم تتوفر ملفات مكتبة إضافية. روجعت ملفات الحزم الموقّعة لتوزيع Debian في مختبر منفصل. لا تُعامل الروابط الواردة في السجل وحدها كدليل معاينة. [اختبار الآلة](scripts/rp01-security.vm.sh) و[اختبارات الحالات السلبية](scripts/rp01-security.test.mjs) يختبران القرارات التالية.

| المعرّف والمصدر الرسمي | ما روجع وتطبيقه |
|---|---|
| R044 · [Debian](https://www.debian.org/doc/) · [UFW](https://sources.debian.org/src/ufw/) | حزمتا 0.36.2-1 و0.36.2-9. روجع `backend_iptables.py` و`before.rules` ومخرجات السلاسل في المختبر. التحقق من سياسة المنع ومنافذ المصادر على الواجهة دون إعادة تهيئة الجدار. UFW مرخّص GPL-3. |
| R123 · [Fail2ban](https://github.com/fail2ban/fail2ban) | حزمتا Debian 1.0.2-2 و1.1.0-8. روجع `jail.conf` و`defaults-debian.conf` وآلية عرض الإجراءات في العميل. ربط المنفذ بالفعل النشط، وفحص استجابة الخدمة قبل إعادة التحميل. GPL-2 أو أحدث. |
| R044 · [OpenSSH](https://manpages.debian.org/bookworm/openssh-server/sshd.8.en.html) | حزمتا 9.2p1 و10.0p1 بتراخيص OpenSSH/BSD. استُخدم مخرج `sshd -T` مع `ss` لإثبات المنفذ المخصص في المختبر. لا نسخ لمصدر خارجي ولا اعتماد جديد في pnpm. |

يحفظ [الفهرس](docs/reference-v24.0.2/reference-register.csv) 213 عنوانًا مميزًا من التكليفين والمكتبة الهندسية والبحث المرتبط بالاختبارات. تتداخل المصادر. استُخرج 71 رابطًا عامًا للمشاريع من المكتبة الهندسية بصلاحية القراءة. بقي نص الصفحة الخاص في مكانه. لم يُعدّل أي مستودع أو صفحة خارجية. [سجل البصمات](docs/reference-v24.0.2/source-lock.json) يربط البصمة بعنوان القراءة والمراجعة حين تتوافر. حفظ العنوان وحده لا يثبت صلاحيته أو ترخيصه. حُفظ النصّان الأصليان في المجلد نفسه كمتطلبات تاريخية. عند تعارضهما تُقدّم حدود العمل المحلي وسلامة البيانات.

تتضمن حزمة المراجع المستقلة الأرشيف الأصلي دون تغيير وعينات من وثائقه الـ22 بالبصمات، ومنها الوثائق الاثنتا عشرة المطلوبة وسجل 24.0.1. رخصة المشروع MIT وحقوق s4lfanet محفوظة في LICENSE. لا تحمل الروابط تصريحًا لإعادة نشر مواد الأطراف الأخرى. استُفيد من مواصفات وسلوكيات محددة ولم تُستورد شفرات أو منصات مراقبة.

## ما غيّر التنفيذ أو قيّد قبول النتائج

| المرجع والجزء | المسألة والقرار | موضع التطبيق أو الاختبار | حدّ الدليل |
|---|---|---|---|
| RFC 2865 §§3–5 وRFC 5080 §2 | ربط العميل المُرسل بالراوتر، ومنع الخلط بين الكرت وحساب PPP | backend/freeradius-config/mods-available/rest وaccess-policy.ts وv242-nas.test.mjs | عنوان المصدر مع PAP في شبكة محلية. يتطلب NAT أو الوسيط المعتمد اختبار تعريف مستقل |
| RFC 2866 §§4–5 وRFC 2869 §§5.1–5.2 | ثبات Stop ومنع تراجع عدادات 64 بت عند التأخير | v242-radius-wire.cjs وv24-mariadb-live.ts | تبادل UDP مع FreeRADIUS 3.2.7 وMariaDB |
| RFC 5176 §§2–3، RouterOS RADIUS Client وIncoming | لا اعتماد لفصل جلسة دون ACK مطابق | اختبارات ACK في pnpm test | يلزم NAS حقيقي لكلا الإصدارين |
| RFC 6614 §2 ومرجع توثيق FreeRADIUS 3.2.8 | حصر المصدر في شبكة خاصة، ومراجعة إعداد SQL وREST بحسب الإصدار | قوالب backend/freeradius-config | لم تُختبر RadSec ولا يُفترض تطابق 3.2.7 مع كل نسخة |
| RFC 8032 §5.1، Node 24 crypto.verify وGit archive DESCRIPTION | مصادقة بيانات الإصدار وربط الشجرة والحجم والبصمة | server-update-policy.ts وsigned-release.test.mjs وv242-panel-lab.mjs | مفتاح مختبري مؤقت. لا تفويض للنشر |
| Prisma Transactions، Idempotent APIs وIsolation level | تثبيت إيصال الدفع عند الإعادة ومعاملة متسقة | invoice-receipt.ts وv24-mariadb-live.ts | بيانات مصطنعة، بلا مزوّد مدفوعات |
| MariaDB mariadb-dump، single-transaction | نسخة متّسقة للجداول المعاملاتية واستعادة موازية | db-backup-verify.sh وv242-restore.cjs | لم يشمل انقطاعًا كهربائيًا فعليًا |
| LibreNMS عند `a830932fc5001f54375978f0c92f049e19c05c1c`، FD-ONU-MIB / onuLaserRxPower، CDATA-GPON-MIB / gponOnuOpticalRxPower | حقل الاستقبال الأول Integer32 في العمود 36 والثاني DisplayString في العمود 4. كلاهما للقراءة فقط. لا تعميم للوحدات | backend/src/lib/olt/profiles.ts وpon-snmp.ts | فُهرس V1600D. يشترط تحديد firmware ومقارنة قراءات الجهاز قبل الاعتماد. لم نعد توزيع ملفات المورّد |
| starlink_exporter عند `d8363a4f84109f9c1f2382dc2011f2b92965916d`، README / Usage وFlags، GPL-3.0 | واجهة غير رسمية تختلف بتغيّر البرنامج. إبقاء التشخيص مقيدًا بعناوين خاصة يختارها المشغّل | starlink-inventory.ts وstarlink-diagnostics.test.ts | اختبار السياسات فقط، دون محطة أو إضافة Prometheus |

## بصمات الشواهد التاريخية

تطابقت بصمات الملفات الخمسة مع [قفل المشروع السابق](docs/radius2-historical-reference-lock.json). تقتصر الفائدة على مقارنة متطلبات ملكية Wi-Fi، واستعادة الخدمة، وتحديث اللوحة، وإظهار إخفاق الفاتورة، وجلسة العميل. لا يثبت أي منها قبول تنفيذ هذا الإصدار. أسماء المشروعين مختلفة وقناة التحديث الحالية محفوظة.

| الملف | المراجعة | Git blob |
|---|---|---|
| frontend/src/app/customer/wifi/page.tsx | `6a8104a611262669222a7cf8bb647d1cf0716038` | `7bae1a804c4066cbd875a1d738a33d842c23f6e5` |
| frontend/vps-install/safe-update/debian-vm-service-guest.sh | `44e86965c5b95971086913b28f897bf9bc97226d` | `7cbef9f5c651d47478cb6be3bdf30fff6d4b8e6f` |
| frontend/src/components/admin/ServerUpdatePanel.tsx | `2c24ca2490471ad76e6a59f80472c0f14aaafd84` | `830d9317640c0c58251c2379ea1aa66cb3be31b6` |
| frontend/src/components/invoices/InvoiceLoadFailure.tsx | `c1c75d94aa2f25acd2f2414c9eb381040a3c5414` | `9aaae0d3719c870ad48891cd65ab8133dcc7c13a` |
| mobile/customer_app/lib/features/auth/auth_provider.dart | `f60bb83f51360eeedb711c43bfbec4a3f885ae9f` | `02b5fe0c416b4989fbd20dc0e471c7bf25ddea4c` |

تسجّل [المصفوفة](MASTER-DEVELOPMENT-STATUS.md) القيود الوظيفية. تُراجع الرخصة والمراجعة المثبتة قبل أي إعادة استخدام جديدة. تخضع مواصفات RFC لإشعارات الحقوق بداخلها، وتُحفظ حقوق سائر التوثيق لأصحابه.

## 20 ديسمبر 2026 · المرحلة 01 · ب01

[سجل المراجع](docs/reference-v24.0.2/reference-register.csv) و[قفل المصادر](docs/reference-v24.0.2/source-lock.json) مرجعان للفهرسة. روجعت الأقسام الآتية للقراءة والمقارنة فقط. لم تُضف تبعية ولم تُنسخ شيفرة أو وثائق من مشروع آخر. تشير تواريخ README إلى تاريخ المراجعة، دون تثبيت إصدار تنفيذي خارجي.

| المرجع والإصدار والحقوق | الجزء المقروء والمقارنة | القرار ودليله في المشروع |
|---|---|---|
| R207 · [Prisma ORM 6](https://www.prisma.io/docs/orm/v6/prisma-client/queries/transactions#idempotent-apis) · العميل المحلي 6.19.3 · [المشروع Apache-2.0](https://github.com/prisma/prisma) | المعاملات التفاعلية وإعادة الطلب بأثر واحد. تمنع معاملة الاعتماد وحدها تكرار القرار لمعرّف موجود، وتبقى فجوة إنشاء معرّفين للمحاولة ذاتها. | اعتُمد قيد تفرد مع [ترحيل إضافي](backend/prisma/migrations/20261220006000_v24_topup_retry/migration.sql) وقفل الحساب في [POST](backend/src/app/api/customer/topup-request/route.ts). أثبت [اختبار الشحن](backend/tests/topup-request.mariadb.lab.ts) صفًا واحدًا لأربع محاولات. |
| R143 · [OpenAPI 3.2.1](https://spec.openapis.org/oas/v3.2.1.html#parameter-object) · [ترخيص المواصفة](https://github.com/OAI/OpenAPI-Specification/blob/main/LICENSE) | يصف القسم 4.12 معاملات الترويسة. احتاجت النماذج الحالية أيضًا حقلًا في جسم multipart. اسم المفتاح وسياسة إعادته قراران محليان. | وُثّق الفرق في [الفهرس](docs/API-MATRIX-AR.md). تمنع [topupRequestId](backend/src/server/finance/topup-request.ts) التعارض أو التكرار برمز 400. اختُبرت الحدود 16 و96 والتعارض مع البيانات برمز 409. |
| R002 · [Salfanet Radius](https://github.com/mikrotikscript/salfanet-radius) · README في 2026-12-20 · MIT | وصف رفع التحويل ومراجعته يدويًا يوافق تدفق العمل. لا يكفي وصف الميزة لإثبات عدم تكرار القيد. | احتُفظ بفصل الإدخال عن [decideTopup](backend/src/server/finance/review-topup.ts). لا استيراد. أثبتت [المقارنة](PERFORMANCE-REPORT.md) أن الدخل ظل صفرًا قبل الاعتماد وصار 10,000 بعده بدلًا من 20,000. |
| R003 · [FreeRADIUS Server](https://github.com/FreeRADIUS/freeradius-server) · README في 2026-12-20 · GPL-2.0 | وصف خادم السياسات والبروتوكولات. معرّف جلسة الشبكة لا يمثّل عملية شحن المحفظة. | استُبعد تغيير خادم المصادقة في ب01. القرار المحاسبي في [settleInvoice](backend/src/server/finance/settle-invoice.ts). نجحت حالتا [دفتر الدخل](backend/tests/legacy-ledger.mariadb.lab.ts). تأجل اختبار بروتوكول الأجهزة حتى مرحلة الربط. |
| R005 · [OpenWISP RADIUS](https://github.com/openwisp/openwisp-radius) · تعريف واجهة REST لخادم FreeRADIUS 3 في 2026-12-20 · GPL-3.0 | قورنت حدود الإدارة والواجهة بملكية طلب الشحن محليًا. لا يلزم إدخال خادم إدارة جديد لعزل المحاولات. | بقيت هوية الجلسة ونطاق المشغّل في [listTopups وdecideTopup](backend/src/server/finance/review-topup.ts). اختُبر مفتاح واحد لحسابين مختلفين ورفض المراجعة خارج النطاق. يتواصل تدقيق بقية الأدوار في 01. |

تفصل [نتائج الاختبار](TEST-RESULTS.md) الملاحظات المحلية عن التكامل والأجهزة. لا تمثل هذه التجارب قياسات أداء للمشروعات المرجعية.

## 20 ديسمبر 2026 · المرحلة 01 · فاتورة المشترك وعزل الجلسات

| المصدر والحقوق | القرار بعد المقارنة | الدالة والدليل |
|---|---|---|
| R207 · [Prisma ORM 6، التحكم المتفائل بالتزامن](https://www.prisma.io/docs/orm/v6/prisma-client/queries/transactions#optimistic-concurrency-control) · العميل 6.19.3، Apache-2.0 | يكتشف فحص نسخة السجل تغير المشترك. قد تتغير ضريبة الباقة وحدها، لذا تقارن الفاتورة بيانات المعاينة ثم يعيد المعالج قراءة المشترك والباقة تحت القفل ويختبر تكرار الدورة. | [POST](backend/src/app/api/invoices/generate/route.ts) و[اختبارات الفاتورة](backend/tests/single-invoice.mariadb.lab.ts). نتج عن تأكيدين متزامنين إصدار واحد ورفض واحد، وبقي العدد الأقصى 3 استعلامات في المعاينة مع 1,000 فاتورة سابقة. |
| R143 · [OpenAPI 3.2.1، جسم الطلب](https://spec.openapis.org/oas/v3.2.1.html#request-body-object) · [ترخيص المواصفة](https://github.com/OAI/OpenAPI-Specification/blob/main/LICENSE) | اعتمدنا شكلين منفصلين للطلب في [الفهرس](docs/API-MATRIX-AR.md). أظهر اختبار التوافق أن إضافة علامة معاينة إلى جسم الإصدار السابق كانت تسمح بالكتابة على الخادم القديم. | يبني [subscriberInvoiceBody](frontend/src/app/admin/pppoe/users/%5Bid%5D/subscriber-invoice.ts) الطلبين دون نطاق الإصدار القديم. يمنع [اختبار الواجهة](frontend/scripts/subscriber-invoice.test.mjs) عودة حقول المجموعة، ويمتنع المعالج عن قبول خليط الهيئتين. |
| R039 · [React 19، تنظيف أثر طلبات البيانات](https://react.dev/reference/react/useEffect#fetching-data-with-effects) · [React 19.2.8 بترخيص MIT](https://github.com/facebook/react) | تجاهل الرد المتأخر يحمي من السباق. يجب أيضًا منع عرض منح الحساب السابق قبل تشغيل الأثر. رُبطت النتيجة بهوية الجلسة مع إلغاء الطلب القديم وإبطال التأكيد المعلّق. | [usePermissions](frontend/src/hooks/usePermissions.ts) و[صفحة الخدمة](frontend/src/app/admin/freeradius/status/page.tsx). لم يُرسل أمر متأخر بعد تغيّر الصلاحية في [اختبار الروابط](frontend/scripts/portal-links.test.mjs). |
| R003 وR005 · [FreeRADIUS](https://github.com/FreeRADIUS/freeradius-server) و[OpenWISP RADIUS](https://github.com/openwisp/openwisp-radius) · المراجعة السابقة بتاريخ 20 ديسمبر، GPL-2.0 وGPL-3.0 | أعيد استخدام سياسة التحقق المحلية من ملكية عنوان جهاز النفاذ ضمن نطاق المشغّل. لم نعتمد تطابق اسم المشترك وحده لربط جلسة بفرع. | [subscriberNasAddresses](backend/src/server/services/radius/access-policy.ts) و[اختبار راوترين](backend/tests/subscriber-register.mariadb.lab.ts). ظهر عنوان الراوتر السابق قبل الإصلاح، وبقي العنوان المصرح به وحده بعده. فحص الأجهزة الحقيقية مؤجل إلى 14. |

استخدام المراجع للقراءة. لا حزم أو شيفرات خارجية جديدة في هذا التغيير.

## 20 ديسمبر 2026 · المرحلة 01 · عزل الحساب والراوتر

| المرجع والجزء المراجع | المقارنة والقرار | التطبيق والدليل | الحقوق |
|---|---|---|---|
| R003 · [FreeRADIUS v3.2.x، مخطط MySQL عند 105b19e4](https://github.com/FreeRADIUS/freeradius-server/blob/105b19e4746c1af2e2278b9751a0d5acfa4caf4a/raddb/mods-config/sql/main/mysql/schema.sql) · جدولا `radacct` و`radpostauth` | قورن المخطط بـ[Prisma المحلي](backend/prisma/schema.prisma). يحمل سجل المحاسبة عنوان الجهاز. لا يثبت اسم الحساب وتوقيت المصادقة في السجل الآخر هوية الراوتر. اعتمدنا عزل المحاسبة وحجب التاريخ غير القابل للإسناد عن الدور المقيّد. أُجّل جمع دليل المصادقة لكل جهاز إلى حين تصميم تخزين موثوق. | [subscriberRouterEvidence](backend/src/server/services/radius/access-policy.ts) و[نشاط المشترك](backend/src/app/api/pppoe/users/%5Bid%5D/activity/route.ts) و[اختبارات السجل](backend/tests/radius-history-scope.test.mjs). لم تُجرَ قراءة عالمية لحساب مقيّد. | رخصة مشروع الخادم GPL-2.0. قراءة ومقارنة فقط، بلا نقل مخطط. |
| R033 · [RFC 2866 §4.1 و§5.5 والجدول في §5](https://www.rfc-editor.org/rfc/rfc2866.html) · تعريف جهاز النفاذ والجلسة | يقبل البروتوكول أكثر من طريقة لتعريف جهاز النفاذ. لا يملك التطبيق هنا ربطًا موثوقًا للاسم القصير، لذلك اقتصر القرار المحلي على عنوان جهاز متفرد، وربط نتيجة الاستطلاع بالجهاز المستدعى. لم نعتبر اقتران مجموعتين مستقلتين من الأسماء والعناوين كافيًا. | [resolveOnlineUsernames](backend/src/server/services/radius/online-status.service.ts) و[filterBySession](backend/src/server/services/subscriber-register.ts). أثبت [مختبر النقل](backend/tests/subscriber-register.mariadb.lab.ts) حالة التقاطع. بلغ المئين 95 عشرة أوامر SQL للصفحة بعد التحقق. | معيار IETF وفق إشعار حقوق الوثيقة. استُخدم وصف الحقول دون نسخ. |
| R143 · [OpenAPI 3.1.0، Paths وPath Item](https://spec.openapis.org/oas/v3.1.0.html#paths-object) · متابعة قرار الدفعة السابقة | عُزلت فروع الفعل والعنوان المرتبطة بالشرط نفسه بدل ضرب كل الأفعال في كل العناوين. يرفض الاختبار العنوان الذي يتعذر تتبع مصدره. | [localTargets](frontend/scripts/web-api-surface.test.mjs) طابق 94 اختيارًا في 57 موضعًا. راجع [حدود الفحص](docs/PHASE-04-INDIRECT-AR.md). | Apache-2.0 للمواصفة، لا استيراد لمكتبة. |

## 20 ديسمبر 2026 · المرحلة 01 · بيانات المشترك ورفع الملفات والتزامن

استُخدمت المفاتيح من سجل المراجع ذي 213 عنوانًا. الروابط التفصيلية أدناه توثّق الأجزاء المقروءة. بقيت مقارنة Salfanet وFreeRADIUS وOpenWISP في قرارات ب01 والتدقيق أعلاه. لم تُنسخ شيفرة أو تُضف تبعيات.

| المرجع والإصدار والحقوق | المشكلة والمقارنة | القرار والتطبيق | الدليل |
|---|---|---|---|
| R051 · [OWASP API3:2023، الوقاية](https://owasp.org/API-Security/editions/2023/en/0xa3-broken-object-property-level-authorization/) · إرشاد بالقراءة | الإذن برؤية سجل لا يحدد الحقول التي يتلقاها المستخدم. كان إخفاء الحقل في الشاشة يُبقيه ضمن الاستجابة. | اعتماد اختيار الحقول في [subscriberFields وvalidSubscriberBody](backend/src/server/services/subscriber-register.ts) وتفويض منفصل لطلب الكشف. | اختبارا القائمة والتصدير فشلا قبل الإصلاح، ونجحت حزمة ب08 بعده. |
| R036 وR207 · [اختيار الحقول](https://www.prisma.io/docs/orm/v6/prisma-client/queries/select-fields) و[المعاملات التفاعلية](https://www.prisma.io/docs/orm/v6/prisma-client/queries/transactions) · Prisma ORM 6، العميل 6.19.3 بترخيص Apache-2.0 | حفظ الاشتراك قبل RADIUS يترك بيانات غير متطابقة عند انشغال الطابور. | اعتماد تحديث مشروط داخل معاملة في [updatePppoeUser](backend/src/server/services/pppoe.service.ts) مع إعادة قراءة صلاحية الفرع قبل الكتابة. | [تغيّر الفرع وفشل الطابور](backend/tests/subscriber-register.mariadb.lab.ts)، و65,330 بايت لصفحة السجل عند p95. |
| R117 · [OWASP File Upload، النوع والتوقيع واسم الملف](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) · نسخة الويب في 20 ديسمبر 2026 · قراءة مرجعية | يمكن ألا يطابق اسم الصورة محتواها. فحص اللاحقة وحدها لا يثبت سلامة الملف. | اعتماد فك الصورة وإعادة ترميزها وحدود الحجم والبكسلات في [readMobilePhoto](backend/src/server/services/mobile-photo-upload.ts). | [7 اختبارات للرفع](backend/tests/mobile-uploads.test.mjs)، بما فيها ملف تالف وتعارض النوع. |
| R143 · [OpenAPI 3.2.1](https://spec.openapis.org/oas/v3.2.1.html) · واجهات HTTP وتعريف العمليات · [ترخيص المواصفة](https://github.com/OAI/OpenAPI-Specification/blob/main/LICENSE) | لا يثبت تطابق عنوان الاستدعاء تطابق نوع الطلب وحقول النموذج. | اعتماد ربط الفعل والمسار والحقل والنتيجة في [مصفوفة رفع الملفات](docs/PHASE-01-MOBILE-FORMS-AR.md). لم يُعتمد توليد عميل جديد. | [22 حالة استدعاء](mobile/scripts/multipart-contracts.test.mjs) موزعة على 18 وجهة. |
| R003 وR033 · مخطط FreeRADIUS 3.2.x و[RFC 2866](https://www.rfc-editor.org/rfc/rfc2866.html) كما في سجل الدفعة الثالثة | تشابه الأسماء لا يثبت ملكية الجلسة. فصلنا مسح المرشحين عن قرار الإرسال. | اعتماد صفحات ومعرّف أخير ثابت في [disconnectExpiredVoucherSessions](backend/src/server/services/voucher-access.ts)، مع تحقق مستقل في [disconnectSessions](backend/src/server/services/radius/verified-disconnect.ts). | [اختبار فقد القفل والتعارض](backend/tests/voucher-expiry.test.mjs)، و[محاكاة 25 ألف جلسة](PERFORMANCE-REPORT.md). مؤجّل للأجهزة في 14. |

## 20 ديسمبر 2026 · المرحلة 01 · تنزيل المرفقات وإعادة المحاولة والطباعة

[طلب المرحلة 22](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22) · [الشيفرة والاختبارات ec9c1a74](https://github.com/salehbinamrat/Hadramout-RadiusPlus/commit/ec9c1a74bfb5a3c9e72560ab4b80047035ba3cb9) · [نتائج آخر نسخة](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22/checks)

قورنت مراجع [السجل](docs/reference-v24.0.2/reference-register.csv) و[بصماته](docs/reference-v24.0.2/source-lock.json) مع مسارات النسخة 24.0.3. أعيد استخدام مراجعة R002 وR003 وR005 وR143 أعلاه وقرار المكتبة الهندسية الخاصة بالمشروع بشأن المقارنة الانتقائية. لم يُنسخ كود خارجي. بقيت رخص المشروع والتبعيات كما هي، وأُعلنت Dio الموجودة في التطبيقات تبعية مباشرة للمكتبة المشتركة.

| المرجع والمقطع | القرار ودليل التنفيذ |
|---|---|
| R042 وR043 · [تحويل HTML في printing](https://pub.dev/documentation/printing/latest/printing/Printing/convertHtml.html) وإصدار القفل 5.16.0، [طباعة HTML في Android](https://developer.android.com/training/printing/html-docs) من API 19 · وثائق واجهات فقط | استُبعدت الدالة المهجورة. لا يلائم ملف دفعة كاملة اختيار مخزون متفرق لوكيل. رُبط [تسليم القالب](mobile/shared_ui/lib/src/voucher_print.dart) بعرض Android محلي دون شبكة أو JavaScript وبمراجعة المخزون. [اختبار القناة](mobile/shared_ui/test/voucher_print_test.dart) و[المخزون](backend/tests/print-stock.lab.cjs) لا يقيسان الجهاز. |
| R045 · [Nginx، توجيهات التخزين والتمرير](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) · الوثيقة الجارية في تاريخ المراجعة، قراءة إعدادات | استُبعد التقديم المباشر للمجلد الخاص. تمنع [قواعد الموقع](deploy/nginx/uploads.inc) تسجيل اسم الملف وتخزين الرد المشترك. [اختبار الترحيل](scripts/upload-proxy.test.mjs) ومختبر Debian يحددان المسارات المدعومة. |
| R050 وR051 وR117 · [OWASP، فصل التخزين وإذن الوصول](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) · سلسلة إرشادات CC BY-SA 4.0، قراءة مفاهيم | ربط [الإرفاق](backend/src/server/services/upload-claim.ts) بالرافع، وعزل [صلاحية التنزيل](backend/src/server/services/private-upload-access.ts) عنه. تبيّن [القياسات](PERFORMANCE-REPORT.md) أثر البكسلات في التحويل. |
| R003 · مخطط FreeRADIUS 3.2.x المراجع سابقًا، [وثيقة CoA التطويرية](https://www.freeradius.org/documentation/freeradius-server/4.0.0/howto/protocols/radius/using_coa.html) للإحاطة فقط | لا يُنقل إعداد من إصدار 4 التطويري إلى 3. استُبقي تنفيذ التحقق من الإقرار واختُبر [الربط بالجلسة الأصلية](backend/tests/subscriber-device-queue.test.mjs). لم تُعدّل أجهزة أو إعدادات تشغيلية. |

## قرارات إغلاق التدقيق 01 · 20 ديسمبر 2026

تستكمل المقارنة [سجل المراجع](docs/reference-v24.0.2/reference-register.csv) والمكتبة الهندسية وقرارات الدفعات السابقة. اقتصر الاستخدام على مراجعة الوثائق والتصميم دون نقل شيفرة أو إضافة تبعية.

| المصدر والنطاق والترخيص | القرار المحلي ودليل مراجعته |
|---|---|
| R002 · [Salfanet RADIUS](https://github.com/mikrotikscript/salfanet-radius) · README · MIT | استُخدم حصر وظائف الإدارة والفوترة للمقارنة. فُصلت صلاحيات المضيف عن إدارة راوتر معيّن في [اختبارات الشبكة](backend/tests/network-operation-scope.test.mjs) بدل توريث دور عام لكل موظف. |
| R003 · [FreeRADIUS](https://github.com/FreeRADIUS/freeradius-server) · README ومخطط 3.2.x المثبّت أعلاه · GPL-2.0 | ميّزنا حفظ الحالة في قاعدة RADIUS عن إقرار فصل جلسة على الراوتر. اختبر [مختبر الطابور](backend/tests/phase01-closure-cost.lab.mjs) الفقد والتكرار على مستوى الصفوف وحدها. |
| R005 · [OpenWISP RADIUS](https://github.com/openwisp/openwisp-radius) · وصف واجهة REST · GPL-3.0 | استُخدم لمقارنة حدود مسؤولية الواجهة. يُراجع النطاق في الخادم ولو أُخفي الزر في العميل. يختبر [عقد الموظف](backend/tests/active-operator.test.mjs) تغيّر الدور والمرشّحات. |
| R143 · [OpenAPI 3.2.1](https://spec.openapis.org/oas/v3.2.1.html#parameter-object) · Apache-2.0 | طوبقت الطريقة والمسار والمعاملات الديناميكية في [الجرد](frontend/scripts/phase01-census.test.mjs) و[مصفوفة API](docs/API-MATRIX-AR.md). عُزلت الأصول الثابتة والاستدعاءات المغلّفة عن العد المباشر. لا يثبت الجرد وحده صحة كل حمولة. |

### متابعة قرارات التدقيق

- طُبّق قرار R005 في [قائمة المناطق](backend/src/app/api/pppoe/areas/route.ts) عند بناء شرط القراءة وحساب المشتركين، مع فصل قراءة الفرع عن الذاكرة المشتركة. أثبت [مختبر MariaDB](backend/tests/network-inventory.mariadb.lab.ts) عزل العدد ورفض إزالة قيد الموظف. يوضّح [عقد الواجهة](docs/API-MATRIX-AR.md) دلالات الردود وفق فصل الأفعال في R143.
- استنادًا إلى فصل سجل المحاسبة عن إقرار الجهاز في R003، تحفظ [دالة الاستبدال](backend/src/server/services/external-task.service.ts) معرّفات المراجعة فقط عند تغيّر هدف الفصل. أثبت [اختبار التراجع](backend/tests/radius-retry.mariadb.lab.mjs) بقاء الجلسة مفتوحة. راجع [قياس عدد الصفوف](PERFORMANCE-REPORT.md). لم تتغير التبعيات أو التراخيص.

## RP-02 · 22 ديسمبر 2026

رُوجع R144 في سجل المراجع وقفل المصادر ثم [قسم os.networkInterfaces في Node.js 24.22.3](https://nodejs.org/download/release/v24.22.3/docs/api/os.json) مباشرة. تصف الوثيقة مصفوفات العناوين وعائلتي IPv4 وIPv6. قرار رفض الفحص الفارغ أو غير القابل للقراءة سياسة أمان محلية. اختبرنا عودة البيانات وتغيّرها والفشل بترتيب واضح قبل قراءة اعتماد الجهاز في [اختبارات الفحص](backend/tests/antenna-inspection.test.mjs). وحدة مدمجة في Node.js بترخيص MIT، بلا حزمة جديدة. تعذّر الوصول إلى مكتبة Notion من بيئة التنفيذ.
