# سجل المرجعيات — 24.0.1 المحلي

حُدّث هذا الملف القائم لتجنّب إنشاء سجلين مختلفين. مصدر العمل الوحيد أرشيف 24.0.0 المحلي. لا نقل برمجي من مصدر خارجي ولا إضافة مكتبة تشغيلية. تطبق رخصة MIT المحفوظة في [LICENSE](LICENSE) على المشروع بحسب نصها، ولا يُستدل منها على ترخيص مشروع آخر. هوية التعديلات `8123489103c9b37b6fffa1be7a331ead85ceefbe`.

## قرارات الاستفادة

| المرجع والجزء | الثغرة الوظيفية أو القيد | القرار وموقع التنفيذ | الدليل |
|---|---|---|---|
| [توثيق Prisma للمعاملات](https://www.prisma.io/docs/orm/prisma-client/queries/transactions) — العزل بين القراءات، عميل المشروع 6.19.3 | احتمال قراءة قيمتين من حالتين زمنيتين مختلفتين | اختيار RepeatableRead في `backend/src/server/finance/historical-pricing.ts` | عمليتا عميل و40 قراءة مع تغير أهلية سجل |
| [مرجع MariaDB](https://mariadb.com/kb/en/) — EXPLAIN وCHECKSUM TABLE وmariadb-dump، مختبر 11.8.9 | الحاجة لقياس الخطط وصحة الاسترجاع | `backend/tests/v24-query-benchmark.ts` وفحص تاريخ الهجرات في deploy | [خطط وقياسات فعلية](docs/verification-v24.0.1/benchmarks.json) و150 جدولًا مستعادًا |
| [معايير RADIUS](https://www.rfc-editor.org/rfc/rfc2865) و[المحاسبة](https://www.rfc-editor.org/rfc/rfc2866) و[التفويض الديناميكي](https://www.rfc-editor.org/rfc/rfc5176) و[إرشادات التنفيذ](https://www.rfc-editor.org/rfc/rfc5080) | فصل سياسة الخادم عن نتيجة مصادقة الجهاز الفعلية | لم يتبدّل البروتوكول أو دور FreeRADIUS. اختبارات `backend/tests/v24-radius-local.cjs` | اختبار REST مباشر وفحص إعداد 3.2.7 دون ادعاء مطابقة بروتوكولية |
| [توثيق GitHub Actions](https://docs.github.com/en/actions) — شروط تبعية الوظائف | نجاح أمر اختبار فارغ | تشغيل المجموعات فعليًا وربط البناء بها في `.github/workflows/check-web.yml` | تنفيذ محلي والتحقق من رسم التبعيات، بدون CI خارجي |
| [المكتبة التنظيمية](https://app.notion.com/p/4237d0c3ee9881749acae6b0020daf3e) | الفصل بين التوجيه ودليل التنفيذ | استُخدمت للقراءة التخطيطية فقط قبل حصر العمل محليًا | لا تسند إليها نتيجة نجاح أو مصدر شفرة |

هذه وثائق أو معرفات مواصفات للاسترشاد فقط. لا نسخ كود ولا افتراض رخصة لإعادة توزيع موادها. لم تُثبّت مراجعات لمواقع توثيق متغيرة. تعود نتائج التشغيل حصريًا إلى الشفرة المحلية.

## المستندات المحلية عند بدء العمل

البصمات للأصل قبل تعديل README وهذا الملف. تسجل هوية الوثيقة، ولا تثبت أن كل ما اقترحته قد نُفّذ.

| الملف | SHA-256 |
|---|---|
| [RADIUS2_REFERENCE_REPORT_AR.md](RADIUS2_REFERENCE_REPORT_AR.md) | `b43a659d9fa44617fcf58e467afb46536a6bc66d03860175eb2f9dfd3627036c` |
| [REFERENCE_IMPLEMENTATION_REPORT.md](REFERENCE_IMPLEMENTATION_REPORT.md) | `2a2cda2d0d25edcf8266781408d23832350ba811536cb91b8f2bf6ea3db678c7` |
| [docs/RADIUS2-REFERENCE-AND-AUDIT-AR.md](docs/RADIUS2-REFERENCE-AND-AUDIT-AR.md) | `7e5a985bafa43b96c2d2e2d4d48a346d3a4907952a1b1d2994b8903e144dda92` |
| [docs/radius2-historical-reference-lock.json](docs/radius2-historical-reference-lock.json) | `9eb47a92f142ba6c11d7687657e286e51da055b9142014b8c6a6edab66742469` |
| [docs/ACCOUNTING-EXPORT-REFERENCE-01.md](docs/ACCOUNTING-EXPORT-REFERENCE-01.md) | `21a0a4cda964357840a2f7d4833f487a7546ebcf492d1dbe21b5b796e8239919` |
| [docs/features/OLT-SNMP-REFERENCE.md](docs/features/OLT-SNMP-REFERENCE.md) | `92d17d7fdcf465c6be9d0751065989e49297679e0b8bcf1d5b00a365f5d46169` |
| [docs/ROADMAP.md](docs/ROADMAP.md) | `2ff1ccc91e504ef0589143956f1122b196c72d930a0e747ffb07791862830e3b` |
| [docs/MAINTENANCE_ROADMAP.md](docs/MAINTENANCE_ROADMAP.md) | `dd292bf218c88dc7bbd54fddfd5fbfa64589f07fd329f8a03b952a4342bf53e6` |
| [docs/MIGRATION_ROADMAP.md](docs/MIGRATION_ROADMAP.md) | `22779307910358dd2ed26138325368e5098ce26b04c041f3bdd8884e5ea1badf` |
| [docs/VOUCHER-VISUAL-EDITOR-PLAN.md](docs/VOUCHER-VISUAL-EDITOR-PLAN.md) | `8b8030c49a07a4a6a624d5ff84a755791705af03d9a3f7facf881acb8d556ff0` |
| [docs/NATIVE_APK_REDESIGN_IMPLEMENTATION_PLAN.md](docs/NATIVE_APK_REDESIGN_IMPLEMENTATION_PLAN.md) | `6877a489fb62d180f266876121d21958ec5d0374aa1cf16ebf83413b102c0e8b` |
| [docs/PROFESSIONAL_REFINEMENT_PLAN.md](docs/PROFESSIONAL_REFINEMENT_PLAN.md) | `c1553564a6309f5d7ae451cc68d3361d158fcefadcb806548515eb58b1265f03` |
| [README.md](README.md) | `b785e2431402f3977ead8d725db5d7bba12a65f4caac2b4a0e50adeebb4c7296` |
| [V23-REMAINING-ISSUES.md](V23-REMAINING-ISSUES.md) | `8e7eadad7c8e633a0f5a5c410c46aa5aa97434ae3ae0b705e3950a74ebf7c309` |
| [V23-VERIFICATION-REPORT.md](V23-VERIFICATION-REPORT.md) | `cd7f263736abbbbfd946cc8c0cdd1731ba6c6a5d1a9a12849593aad4977bde9b` |
| [V23-DEVELOPMENT-REPORT.md](V23-DEVELOPMENT-REPORT.md) | `0a1c919252f87e43c58fece261ac6956baa0187f24d0ef418aa69f72873ed783` |
| [V24-VERIFICATION-REPORT.md](V24-VERIFICATION-REPORT.md) | `fe3c0fda507188a5ed95168f62cf7027d3e20083a0546d0a622c274be568ec46` |
| [V24-REMAINING-ISSUES.md](V24-REMAINING-ISSUES.md) | `2cbdafe74a2c9378239c84a4c334d6116cc48d486449cdb9a6feba172e54b3e9` |

## تاريخ منفصل للقراءة فقط

جرت مطابقة خمس إحالات قبل حصر التعديل بالنسخة المحلية، وفق [قفل الإحالات](docs/radius2-historical-reference-lock.json). لم يُستورد تاريخ أو يُدمج فرع أو تُعامل أدلة الماضي كاختبارات للمرشح. لا توجد إعادة توزيع لتلك الملفات ولا اعتماد على رخصتها.

| المراجعة | مسار العنصر السابق | هوية المحتوى |
|---|---|---|
| [`6a8104a611262669222a7cf8bb647d1cf0716038`](https://github.com/salehbinamrat/Hadramout-RADUIS/blob/6a8104a611262669222a7cf8bb647d1cf0716038/frontend/src/app/customer/wifi/page.tsx) | `frontend/src/app/customer/wifi/page.tsx` | `7bae1a804c4066cbd875a1d738a33d842c23f6e5` |
| [`44e86965c5b95971086913b28f897bf9bc97226d`](https://github.com/salehbinamrat/Hadramout-RADUIS/blob/44e86965c5b95971086913b28f897bf9bc97226d/frontend/vps-install/safe-update/debian-vm-service-guest.sh) | `frontend/vps-install/safe-update/debian-vm-service-guest.sh` | `7cbef9f5c651d47478cb6be3bdf30fff6d4b8e6f` |
| [`2c24ca2490471ad76e6a59f80472c0f14aaafd84`](https://github.com/salehbinamrat/Hadramout-RADUIS/blob/2c24ca2490471ad76e6a59f80472c0f14aaafd84/frontend/src/components/admin/ServerUpdatePanel.tsx) | `frontend/src/components/admin/ServerUpdatePanel.tsx` | `830d9317640c0c58251c2379ea1aa66cb3be31b6` |
| [`c1c75d94aa2f25acd2f2414c9eb381040a3c5414`](https://github.com/salehbinamrat/Hadramout-RADUIS/blob/c1c75d94aa2f25acd2f2414c9eb381040a3c5414/frontend/src/components/invoices/InvoiceLoadFailure.tsx) | `frontend/src/components/invoices/InvoiceLoadFailure.tsx` | `9aaae0d3719c870ad48891cd65ab8133dcc7c13a` |
| [`f60bb83f51360eeedb711c43bfbec4a3f885ae9f`](https://github.com/salehbinamrat/Hadramout-RADUIS/blob/f60bb83f51360eeedb711c43bfbec4a3f885ae9f/mobile/customer_app/lib/features/auth/auth_provider.dart) | `mobile/customer_app/lib/features/auth/auth_provider.dart` | `02b5fe0c416b4989fbd20dc0e471c7bf25ddea4c` |

## فهرس المقترحات غير المعتمدة كمصادر تنفيذ

النطاق أدناه فهرسة الموضوعات الواردة في التكليف. لا تدّعي هذه القائمة تحققًا مستقلًا من توافر كل رابط أو ترخيص أو إصدار. لم تُعتمد منها ملفات أو إضافات جديدة. لا يوجد التزام أو ترخيص مثبت للنقل، والتوافق العملي غير مثبت إلا حيث ورد اختبار محلي صريح أعلاه. لا تُستخدم عناوين MIB لمعدة لم يُحدّد موديلها.

### النواة والكروت والراوترات

[github.com/mikrotikscript/salfanet-radius](https://github.com/mikrotikscript/salfanet-radius) · [github.com/FreeRADIUS/freeradius-server](https://github.com/FreeRADIUS/freeradius-server) · [github.com/talkincode/toughradius](https://github.com/talkincode/toughradius) · [github.com/openwisp/openwisp-radius](https://github.com/openwisp/openwisp-radius) · [github.com/RADIUSdesk/rdcore](https://github.com/RADIUSdesk/rdcore) · [github.com/hotspotbilling/phpnuxbill](https://github.com/hotspotbilling/phpnuxbill) · [github.com/lirantal/daloradius](https://github.com/lirantal/daloradius) · [github.com/ispgrid/ispgrid](https://github.com/ispgrid/ispgrid) · [gitee.com/panweilei/ruoyi-radius](https://gitee.com/panweilei/ruoyi-radius) · [github.com/laksa19/mikhmonv3](https://github.com/laksa19/mikhmonv3) · [github.com/digino/pikro](https://github.com/digino/pikro) · [github.com/Uszkido/wirespot](https://github.com/Uszkido/wirespot) · [github.com/ITConnectGE/netfleet](https://github.com/ITConnectGE/netfleet) · [github.com/2GT-Media-Group-LLC/mikrotik-manager](https://github.com/2GT-Media-Group-LLC/mikrotik-manager)

### المراقبة

[github.com/apache/hertzbeat](https://github.com/apache/hertzbeat) · [github.com/ccfos/nightingale](https://github.com/ccfos/nightingale) · [github.com/clarkzjw/starlink_exporter](https://github.com/clarkzjw/starlink_exporter)

### الألياف والمصنعون

[github.com/Kim-puL/OLT_MGMT](https://github.com/Kim-puL/OLT_MGMT) · [github.com/Masamune21-dev/KusumaVisionNMS](https://github.com/Masamune21-dev/KusumaVisionNMS) · [github.com/s4lfanet/nms-ztec320](https://github.com/s4lfanet/nms-ztec320) · [github.com/ukhin101/olt-redaman-api](https://github.com/ukhin101/olt-redaman-api) · [github.com/librenms/librenms/tree/master/mibs/cdata](https://github.com/librenms/librenms/tree/master/mibs/cdata) · [github.com/librenms/librenms/tree/master/mibs/vsolution](https://github.com/librenms/librenms/tree/master/mibs/vsolution) · [jira.observium.org/browse/OBS-4553](https://jira.observium.org/browse/OBS-4553) · [mibs.observium.org/mib/FD-ONU-MIB](https://mibs.observium.org/mib/FD-ONU-MIB/) · [mibs.observium.org/mib/NSCRTV-EPON-ONU-MIB/tables](https://mibs.observium.org/mib/NSCRTV-EPON-ONU-MIB/tables)

### التوثيق التقني



## محتوى تقرير النسخة السابقة كما ورد في الأرشيف

لا تغير الإشارات والنتائج التالية حالة قبول 24.0.1.

# تقرير الاستفادة من المرجعيات

المرجع التنظيمي السابق: [المكتبة الهندسية المعتمدة](https://app.notion.com/p/4237d0c3ee9881749acae6b0020daf3e). لم تُنقل شفرات خارجية، ولا تبعيات جديدة، ولا معمارية بديلة. لا يوجد تثبيت Commit SHA خارجي في هذه الجولة؛ لذلك الاستفادة على مستوى الأفكار/الوثائق فقط، لا اعتماد مكون خارجي أو إثبات تفوقه.

| المرجع | المصدر/المراجعة | التطبيق المحلي | دليل الاختبار/الحدود |
|---|---|---|---|
| [Pikro](https://github.com/digino/pikro) | README العام، تجربة الكروت وQR؛ الترخيص Apache-2.0 بحسب الفهرس السابق، لم يثبت SHA أو LICENSE لالتزام محدد | فكرة QR محلي خالٍ من الاعتمادات: `mobile-connection.ts` و`api/admin/mobile-connection` | اختبار payload والتحقق من الإذن بمولد محاكى، ليس مسح كاميرا أو QR فعليًا |
| [OpenWISP RADIUS](https://github.com/openwisp/openwisp-radius) | README/التوثيق العام: REST وإثبات الهوية/التحقق؛ الترخيص الدقيق للالتزام غير مثبت | فصل عقد الربط عن المصادقة، إغلاق دخول الرقم وحده، `mobile-auth.ts`, `mobile-otp.ts` | اختبارات رفض تجاوز المصادقة، عزل الدور، ميزانية المحاولات؛ لا مزود حقيقي |
| [ISPGrid](https://github.com/ispgrid/ispgrid) | دراسة Notion السابقة لبوابة selfcare والمعاملات؛ MIT بحسب المصدر السابق، لا إعادة فحص Commit في هذه الجولة | تطبيق فكرة المعاملة وحجز/استهلاك تحدي OTP في `mobile-otp.ts` | محاكاة CAS واستهلاك مرة واحدة؛ لا اختبار تنافس MariaDB الحقيقي |
| [ToughRADIUS](https://github.com/talkincode/toughradius)، [RuoYi Radius](https://gitee.com/panweilei/ruoyi-radius) | مرجعيات المحاسبة المركزية من الدراسة السابقة | لم يغير محرك المحاسبة في هذه المرحلة؛ حافظ على إصلاحات P0 ولا إعادة تفعيل الحذف | اختبارات P0 المحلية السابقة، لا تنفيذ جديد مقتبس |
| SALFANET RADIUS | أساس المشروع المرفق | المحافظة على البنية وعقود الأدوار الموجودة، لا إعادة بناء | جرد SHA-256 ومراجعة عدم تغيير مخطط Prisma |

بقية المراجع (RADIUSdesk، PHPNuxBill، daloRADIUS، Mikhmon، WireSpot، NetFleet، MikroTik Manager، HertzBeat، Nightingale، Starlink Exporter وغيرها) تبقى ضمن المكتبة، ولم تنفذ هذه المرحلة استفادة جديدة من مصادرها الفعلية؛ لا ننسب إليها تعديلات دون دليل. قبل نقل أي شيفرة أو اعتماد تبعية يجب تثبيت المصدر والالتزام والترخيص وفحص التوافق.
