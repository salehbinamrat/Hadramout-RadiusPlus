# سجل مرجعيات خطة التطوير المعتمدة

[الخطة وبنود القبول](SYSTEM-DEVELOPMENT-PLAN-AR.md) · [المكتبة الهندسية الأصلية](reference-v24.0.2/reference-register.csv) · [قرارات الاستفادة](../REFERENCE-TRACEABILITY.md) · [دليل التطوير](DEVELOPMENT-REFERENCES-AR.md) · [دراسة الأنتينات](antennas/REFERENCES.md)

اعتمدت الخطة في 21 ديسمبر 2026. تشمل المكتبة السابقة 213 مدخلًا ثابت الترقيم. يربط هذا الملحق 66 مدخلًا تخصصيًا بالخطة. يتكرر بعض المصادر بين المجموعتين وفي أكثر من موضوع. الترقيم وسيلة للإحالة ولا يمثل عدد مصادر فريدة أو اعتمادات برمجية.

## ضوابط الاستفادة

- ابدأ بدالة المشروع واختبارها. سجّل رمز المرجع وإصداره أو بصمته، والقرار المستفاد منه، واسم الاختبار ونتيجته، وأي حدود للدليل في طلب التعديل.
- عاين الفريق سابقًا أجزاء محددة لبعض المراجع. «وصف المشروع» يشير إلى ملف التعريف فقط. أعاد وكيل الشبكة 403 عند محاولة قراءة صفحات الشركات المشار إليها، حتى بعد إعادة المحاولة. لا تُنسب للصفحة المحجوبة نتيجة من مصدر بديل.
- راجع الترخيص والصيانة والأمان والتوافق قبل إضافة اعتماد أو اقتباس شيفرة. حافظ على نسب الأعمال الأصلية. لا تغيير لمعرّفات التطبيقات والروابط التقنية بالاستبدال الشامل.
- اعتماد الخطة لا يجيز تغيير الأجهزة أو النشر أو الدمج. عند تعارض سلوك قديم مع إصدار الجهاز تُحسم المسألة في مختبر مصرح به مع توثيق الطراز والبناء.
- ترمز D إلى بنود المراجعة وT إلى اختبارات القبول. ينقسم بند Android إلى Bluetooth وUSB كي يظهر اختبار كل قناة.

## الوكلاء والموزعون والباقات والطباعة

| الرمز والمرجع | المرحلة | البند أو الاختبار | موضع الاستفادة | حدود المراجعة |
| --- | --- | --- | --- | --- |
| [V01 · Flutter Documentation](https://docs.flutter.dev/) | 2، 4 | D08 وD18 وD28 | فحص بقاء الشاشة، وآخر طلب، وتنظيف الملفات بعد المشاركة. | راجع التدقيق جزءًا محددًا · [الدليل](https://github.com/flutter/flutter/blob/master/packages/flutter/lib/src/widgets/framework.dart) |
| [V02 · Android Bluetooth](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions) | 4، 5 | T04 | الأذونات والاقتران وإعادة الاتصال بطابعتي 58 و80 مم. | تعذّر فتح الصفحة · 403 |
| [V03 · Android USB Host / OTG](https://developer.android.com/develop/connectivity/usb/host) | 4، 5 | T04 | طلب إذن الجهاز والتعامل مع فصله أثناء الطباعة. | تعذّر فتح الصفحة · 403 |
| [V04 · Epson ESC/POS](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/) | 4، 5 | T04 | مطابقة أوامر الطراز وعرض النقاط وجودة الخط العربي وقراءة QR بعد الطباعة. | تعذّر فتح الصفحة · 403 |
| [V05 · FreeRADIUS Documentation](https://www.freeradius.org/documentation/) | 2، 5 | D19 وD20 وT09 | ربط Start وInterim وStop بنفس الجلسة ومنع تكرار المحاسبة. | حُجبت الصفحة، روجع ملف SQL · [الدليل](https://github.com/FreeRADIUS/freeradius-server/blob/master/raddb/mods-config/sql/main/mysql/queries.conf) |
| [V06 · MikroTik RouterOS · RADIUS](https://help.mikrotik.com/docs/spaces/ROS/pages/328097/RADIUS) | 2، 5 | T09 | مطابقة فصل الجلسة والاستعادة على جهاز مختبر. تبقى إدارة MikroTik مستقلة. | دراسة سابقة R208 · حجب حالي |
| [V07 · Prisma Transactions v6](https://www.prisma.io/docs/orm/prisma-client/queries/transactions) | 0، 1 | D09 وT02 وT05 | ذرية الحجز والخصم والتسوية ومنع تكرار الأثر مع إعادة الإرسال. | راجع التدقيق جزءًا محددًا · [الدليل](https://github.com/prisma/web/blob/main/apps/docs/content/docs/orm/v6/prisma-client/queries/transactions.mdx) |
| [V08 · MariaDB](https://mariadb.com/kb/en/) | 0، 3، 5 | D22–D24 وT11 | فحص خطة القراءة وعدد الصفوف واختبار استعادة نسخة منفصلة. | راجع التدقيق جزءًا محددًا · [الدليل](https://github.com/MariaDB/mariadb-docs/blob/main/server/reference/sql-statements/administrative-sql-statements/analyze-and-explain-statements/explain.md) |
| [V09 · OWASP MASVS](https://mas.owasp.org/MASVS/) | 4، 5 | D28 وT03 | سياسة حفظ الرمز والملفات المؤقتة وحدود المشاركة الآمنة. | حُجبت الصفحة، قُرئ التعريف · [الدليل](https://github.com/OWASP/masvs/blob/master/README.md) |
| [V10 · OWASP API Security Top 10](https://owasp.org/www-project-api-security/) | 1، 2، 5 | D03 وD15 وT01 | صلاحية المورد والعملية، وعزل النطاق وحدود الطلب. | معاينة وصف المشروع فقط · [الدليل](https://github.com/OWASP/API-Security/blob/master/README.md) |
| [V11 · Mikhmon V3](https://github.com/laksa19/mikhmonv3) | 4، 5 | T02 وT04 | مقارنة تدفق اختيار الكروت والقوالب وإعادة طباعة الدفعة. | معاينة وصف المشروع فقط · [الدليل](https://github.com/laksa19/mikhmonv3/blob/master/README.md) |
| [V12 · Salfanet Radius](https://github.com/mikrotikscript/salfanet-radius) | 0، 1، 5 | T02 وT05 وT09 | التوافق التاريخي لمعرفات الربط والفوترة والهوتسبوت دون تغيير عشوائي للأسماء. | معاينة وصف المشروع فقط · [الدليل](https://github.com/mikrotikscript/salfanet-radius/blob/master/README.md) |
| [V13 · PHPNuxBill](https://github.com/hotspotbilling/phpnuxbill) | 1، 4، 5 | T02 وT04 | مقارنة تجربة إنشاء وطباعة القسائم وفصل الإصدار عن الطباعة. | معاينة وصف المشروع فقط · [الدليل](https://github.com/hotspotbilling/phpnuxbill/blob/master/README.md) |
| [V14 · daloRADIUS](https://github.com/lirantal/daloradius) | 2، 5 | D19 وT09 | مقارنة عرض الجلسات ومؤشرات المحاسبة وحالات عدم توافر القياس. | معاينة وصف المشروع فقط · [الدليل](https://github.com/lirantal/daloradius/blob/master/README.md) |

## الأنتينات وفق ترقيم التكليف الأصلي

| الرمز والمرجع | المرحلة | البند أو الاختبار | موضع الاستفادة | حدود المراجعة |
| --- | --- | --- | --- | --- |
| [A01 · Ubiquiti UISP](https://uisp.com/) | 4، 5 | T10 | التكامل الاختياري بهوية جهاز ونطاق قراءة محدد. | تعذّر فتح الصفحة · 403 |
| [A02 · UISP Documentation](https://help.uisp.com/) | 4، 5 | T10 | مطابقة الحقول وواجهات الإصدار المثبت قبل أي تكامل. | تعذّر فتح الصفحة · 403 |
| [A03 · airOS 8 User Guide](https://dl.ubnt.com/guides/airOS/airOS_8_UG_V02.pdf) | 5 | T10 | مقارنة الإشارة والضوضاء والطرف المقابل ووضع التشغيل مع الواجهة الأصلية. | تعذّر فتح الصفحة · 403 |
| [A04 · Ubiquiti Firmware Downloads](https://www.ui.com/download/airmax-ac) | 5 | T10 | توثيق الموديل والبناء والتوافق على 8.7.22 دون تحديث جهاز. | تعذّر فتح الصفحة · 403 |
| [A05 · Services-ISP](https://github.com/GeiserX/services-isp/tree/40cab338c23d5d234cc8d77dba493096ff1df0df) | 5 | T10 | فصل قراءة mca-status عن الوظائف الإدارية. | دراسة سابقة في المشروع |
| [A06 · FYP Signal Monitor](https://github.com/Szymon-Kozak/fyp-signal-monitor/tree/924992965c564d835d36d01096d1c35db2162e09) | 5 | T10 | تحقق بنية wstalist وقيم المحطات دون قبول بصمة مجهولة. | دراسة سابقة في المشروع |
| [A07 · UISP Extended](https://github.com/ocolin/uisp-extended/tree/097953d35613f1115375f37a6f781d4d7166fabc) | 5 | T10 | مقارنة اسم اللوحة والموديل وعائلة البرنامج. | دراسة سابقة في المشروع |
| [A08 · Zabbix Ubiquiti Integration](https://www.zabbix.com/integrations/ubiquiti) | 2، 3، 5 | T10 | تمييز أعطال الخدمة عن غياب القياس وحالة الجهاز. | الصفحة محجوبة، بديل موثّق · [الدليل](https://github.com/zabbix/zabbix/blob/bb5adc46383e147f6d13825873ff6d2874e67c5d/templates/net/ubiquiti_airos_snmp/template_net_ubiquiti_airos_snmp.yaml) |
| [A09 · LibreNMS](https://github.com/librenms/librenms/tree/712f53415fc87a8a83ea44480ef5d1bf86558985) | 2، 3، 5 | T10 | تثبيت فهرس الواجهة ووحدة القياس لكل جهاز. | دراسة سابقة في المشروع |
| [A10 · UBNT AirMAX MIB](https://github.com/librenms/librenms/blob/712f53415fc87a8a83ea44480ef5d1bf86558985/mibs/ubnt/UBNT-AirMAX-MIB) | 2، 3، 5 | T10 | مطابقة وحدات الإشارة والضوضاء وفهرس الراديو. | دراسة سابقة في المشروع |
| [A11 · Oxidized](https://github.com/ytti/oxidized/tree/2b961f1d2b469c2e66c944cd7e7fa1bbb1bda7c7) | 5 | T10 وT11 | مقارنة النسخ وحماية أسرار الإعدادات وقابلية الاستعادة. | دراسة سابقة في المشروع |
| [A12 · PyUbiquiti](https://github.com/dannielperez/pyubiquiti/tree/a32c45d9e7fea86c63fa8842f15ef7d216220663) | 5 | T10 | فحص صحة محتوى HTTPS حتى لو عاد برمز نجاح. | دراسة سابقة في المشروع |
| [A13 · Prometheus](https://github.com/prometheus/prometheus/tree/032e10b20723050d460ef9c273c4321e5af207b5) | 2، 3، 5 | D19 وD20 وT10 | التمييز بين انقطاع العينة وتصفير العداد وتغير المعدل. | دراسة سابقة في المشروع |
| [A14 · Prometheus SNMP Exporter](https://github.com/prometheus/snmp_exporter/tree/c2ae9f7ce91e7e3b0c5127ec6f4eddf142c9833d) | 2، 3، 5 | T10 | فصل إعداد الاعتماد عن حقول الرصد والتحقق من الفهرس. | دراسة سابقة في المشروع |
| [A15 · Alertmanager](https://github.com/prometheus/alertmanager/tree/448acfea2e7a9ac15e4b2d678a7e5e6e552e1700) | 2، 3، 5 | T10 وT16 | تجميع حادثة القطاع ومنع تكرار الإشعار وإشعار التعافي. | دراسة سابقة في المشروع |
| [A16 · Grafana](https://github.com/grafana/grafana/tree/245bff35ca89776c537c1ed55b659210c4298789) | 2، 3، 5 | D14 وT10 | تمثيل الفجوات الزمنية دون اختلاق أصفار. | دراسة سابقة في المشروع |
| [A17 · Splynx Monitoring](https://wiki.splynx.com/5.2/networking/hardware) | 4، 5 | T10 | مقارنة ربط الجهاز بالموقع وسياسة التنبيهات والصيانة. | تعذّر فتح الصفحة · 403 |
| [A18 · PyWISP](https://github.com/emibcn/pywisp/tree/623c59d4e2ee0bf1f3d1012f2ca53ecb0f97ab8f) | 5 | T10 | مصفوفة الإمكانيات بحسب عائلة الجهاز. | دراسة سابقة في المشروع |
| [A19 · AirOS Config](https://github.com/euphdk/airos-config/tree/291dcef02a4bf6dc55f94c4ee29e9ca71bf7fbfd) | 5 | T10 وT11 | أرشفة الإعدادات ومنع تطبيق وصفات تعديل قديمة. | دراسة سابقة في المشروع |
| [A20 · UBNT-AirOS](https://github.com/ITJamie/UBNT-AirOS/tree/8d2d4584118467bcae930621dfe6fac69b200883) | 5 | T10 | حصر المسارات التاريخية والتأكد من نسخة الواجهة. | دراسة سابقة في المشروع |
| [A21 · Monitoring AirOS](https://github.com/Kalarumeth/Monitoring-AirOs/tree/9a8f4ec8c58cfd87f3e33c4110fc3be0e2215d00) | 2، 3، 5 | T10 | فصل فقد القياس عن الانقطاع واستعادة الحالة. | دراسة سابقة في المشروع |
| [A22 · Paramiko](https://github.com/paramiko/paramiko/tree/e93073265bd7d3347ccf9f04fc1d37708edf5ea2) | 5 | T10 | مرجع مقارن لبصمة SSH والمهلات. لا اعتماد Python إضافي. | دراسة سابقة في المشروع |
| [A23 · phpseclib](https://github.com/phpseclib/phpseclib/tree/a9f92733e9dcaa901df0ab9c243c92017677b491) | 5 | T10 | مرجع مقارن لعمر جلسة SSH وحدود القراءة. | دراسة سابقة في المشروع |
| [A24 · OWASP](https://owasp.org/) | 5 | T01 وT10 | تقييد وجهات الإدارة والحد من الطلبات ومنع كشف الأسرار. | الصفحة محجوبة، بديل موثّق · [الدليل](https://github.com/OWASP/CheatSheetSeries/blob/e87325e273ef8f1b602b3ad3faddb14d33b8c392/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.md) |
| [A25 · OWASP ASVS](https://github.com/OWASP/ASVS/tree/55c2dab2cbfc9b80c8e838c114febf3b9dea733d) | 5 | T01 وT10 | توثيق صلاحيات كل عملية وهوية الجهاز والشهادة والعزل. | دراسة سابقة في المشروع |

## الأدلة الثمانية في تقرير الفحص

| الرمز والمرجع | المرحلة | البند أو الاختبار | موضع الاستفادة | حدود المراجعة |
| --- | --- | --- | --- | --- |
| [Q01 · TanStack · invalidation](https://github.com/TanStack/query/blob/main/docs/framework/react/guides/query-invalidation.md) | 1 | D10 | مطابقة مفتاح الاستعلام عند تحديث الفترات | راجع التدقيق جزءًا محددًا |
| [Q02 · TanStack · cancellation](https://github.com/TanStack/query/blob/main/docs/framework/react/guides/query-cancellation.md) | 2، 3 | D06 وD25 | تمرير إشارة الإلغاء لعميل القراءة | راجع التدقيق جزءًا محددًا |
| [Q03 · Prisma · pagination](https://github.com/prisma/web/blob/main/apps/docs/content/docs/orm/v6/prisma-client/queries/pagination.mdx) | 2 | D15 وD16 | المؤشر والإزاحة وشروط ترتيب الصفحات | راجع التدقيق جزءًا محددًا |
| [Q04 · Flutter · State](https://github.com/flutter/flutter/blob/master/packages/flutter/lib/src/widgets/framework.dart) | 2 | D18 | صلاحية الحالة بعد الانتظار غير المتزامن | راجع التدقيق جزءًا محددًا |
| [Q05 · W3C · WCAG 2.2](https://github.com/w3c/wcag/blob/main/understanding/22/target-size-minimum.html) | 4 | D27 | قياس الهدف والتباعد والاستثناءات | راجع التدقيق جزءًا محددًا |
| [Q06 · HTTP · safe methods](https://github.com/httpwg/http-core/blob/main/rfc9110.xml) | 1 | D09 | دلالات القراءة الآمنة في HTTP | راجع التدقيق جزءًا محددًا |
| [Q07 · MariaDB · EXPLAIN](https://github.com/MariaDB/mariadb-docs/blob/main/server/reference/sql-statements/administrative-sql-statements/analyze-and-explain-statements/explain.md) | 3 | D23 وD24 | فحص خطة التنفيذ قبل اعتماد فهرس | راجع التدقيق جزءًا محددًا |
| [Q08 · FreeRADIUS · accounting](https://github.com/FreeRADIUS/freeradius-server/blob/master/raddb/mods-config/sql/main/mysql/queries.conf) | 2 | D19 وD20 | حقول محاسبة الجلسات في سجلات SQL | راجع التدقيق جزءًا محددًا |

## مصادر مساعدة مرتبطة بالتنفيذ

| الرمز والمرجع | المرحلة | البند أو الاختبار | موضع الاستفادة | حدود المراجعة |
| --- | --- | --- | --- | --- |
| [X01 · TanStack Infinite Queries](https://github.com/TanStack/query/blob/main/docs/framework/react/guides/infinite-queries.md) | 1، 2 | D06 وD16 | عدم تجاوز صفحة فاشلة وإعادة الجلب بالترتيب. | راجع التدقيق جزءًا محددًا |
| [X02 · RFC 2866](https://www.rfc-editor.org/rfc/rfc2866) | 2 | D19 وD20 | تعريف هوية جلسة المحاسبة. | دراسة سابقة في المشروع |
| [X03 · RFC 5176](https://www.rfc-editor.org/rfc/rfc5176) | 5 | T09 | تأهيل الفصل والإقرار الصحيح في المختبر. | دراسة سابقة في المشروع |
| [X04 · Grafana k6](https://github.com/grafana/k6) | 3 | T14 | قياس أزمنة القراءة ونسبة الخطأ تحت حمل مضبوط. | دراسة سابقة في المشروع |
| [X05 · OpenAPI](https://spec.openapis.org/oas/latest.html) | 0، 2 | D08 وD15 | عقود الطلبات والحقول وحدود الصفحات. | دراسة سابقة في المشروع |
| [X06 · Next.js](https://nextjs.org/docs) | 1، 2 | D01 وD06 | الحفاظ على الفلاتر عند التنقل وربط الطلب بالنطاق. | دراسة سابقة في المشروع |
| [X07 · MariaDB dump](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump) | 5 | T11 | فحص محتوى النسخة واكتمال الاسترجاع. | دراسة سابقة في المشروع |
| [X08 · Prisma Migrate v6](https://github.com/prisma/docs/blob/9286fc3b792e895c91985340dfd87c0502b467eb/apps/docs/content/docs/orm/v6/prisma-migrate/workflows/development-and-production.mdx#L90-L116) | 5 | T12 | فحص توافق المخطط قبل التحديث وبعده. | دراسة سابقة في المشروع |
| [X09 · ssh2](https://github.com/mscdex/ssh2/tree/5b50c54565fd3363d7f62a00a94107b0fd234dea) | 5 | T10 | الاعتماد الموجود وبصمة الجهاز وقراءة مقيدة. | دراسة سابقة في المشروع |
| [X10 · IF-MIB](https://github.com/librenms/librenms/blob/712f53415fc87a8a83ea44480ef5d1bf86558985/mibs/IF-MIB) | 5 | T10 | تمييز سرعة المنفذ عن عدّاد النقل. | دراسة سابقة في المشروع |
| [X11 · SNMPv2-MIB](https://github.com/librenms/librenms/blob/712f53415fc87a8a83ea44480ef5d1bf86558985/mibs/SNMPv2-MIB) | 5 | T10 | هوية النظام ومدة التشغيل وتفسير إعادة التشغيل. | دراسة سابقة في المشروع |
| [X12 · Web Push](https://github.com/web-push-libs/web-push/blob/5cecd530ab2a0fc1ac45210232392c8c6877b01f/README.md) | 5 | T16 | توثيق استلام الخدمة ومراجعة فشل التسليم. | دراسة سابقة في المشروع |
| [X13 · Transactional Outbox](https://github.com/aws-samples/transactional-outbox-pattern/blob/6c2a614c13e0e2a155294ef3756c947461530ec1/README.md) | 1، 5 | D09 وT16 | استئناف المهام ومنع التكرار بعد الانقطاع. | دراسة سابقة في المشروع |
| [X14 · OWASP Authorization](https://github.com/OWASP/CheatSheetSeries/blob/e87325e273ef8f1b602b3ad3faddb14d33b8c392/cheatsheets/Authorization_Cheat_Sheet.md) | 1، 5 | D03 وT01 | التحقق من التفويض عند كل طلب. | دراسة سابقة في المشروع |
| [X15 · Pikro](https://github.com/digino/pikro) | 2 | T09 | مقارنة محدودة ضمن دليل المشروع. | دراسة سابقة في المشروع |
| [X16 · ToughRADIUS](https://github.com/talkincode/toughradius) | 2 | T09 | مقارنة محدودة لمسارات المحاسبة. | دراسة سابقة في المشروع |
| [X17 · OWASP Session Management](https://github.com/OWASP/CheatSheetSeries/blob/9b44ea2c3c0cda4ae91bfb46874151cdf60c2dd0/cheatsheets/Session_Management_Cheat_Sheet.md) | 1، 5 | T01 وT03 | الاحتفاظ برمز الويب في ملف ارتباط محمي وإبطال الجلسة في الخادم. | قُرئ الدليل وربط القرار [باختبارات الجلسة](SYSTEM-DEVELOPMENT-EVIDENCE-AR.md#agent-session). |
| [X18 · OWASP CSRF Prevention](https://github.com/OWASP/CheatSheetSeries/blob/9b44ea2c3c0cda4ae91bfb46874151cdf60c2dd0/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.md) | 1، 5 | T01 وT03 | قصر طلبات المتصفح على المصدر نفسه مع ترويسة مخصصة والتحقق من سياق الطلب. | قُرئ الدليل وربط القرار [باختبارات الجلسة](SYSTEM-DEVELOPMENT-EVIDENCE-AR.md#agent-session). |
| [X19 · OWASP SSRF Prevention](https://github.com/OWASP/CheatSheetSeries/blob/9b44ea2c3c0cda4ae91bfb46874151cdf60c2dd0/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.md) | 1، 5 | T16 | حصر وجهات إشعارات الموزعين في خدمات معروفة مع التحقق عند الحفظ والإرسال. | قُرئ الدليل وربط القرار [باختبارات الجلسة](SYSTEM-DEVELOPMENT-EVIDENCE-AR.md#agent-session). |

## ملفات المختبر المشار إليها في التكليف

لم تظهر النسخ الآتية في الملفات المتتبعة ولا في مرفقات مساحة العمل عند حفظ الخطة. يبقى تقييمها معلقًا إلى توافرها. لا تُستنتج نتائج ميدانية من المحاكاة.

| الملف | عند توفره · T10 |
| --- | --- |
| BeamLab.py | سيناريوهات المحاكاة |
| BeamField.py | منهج أخذ العينات الميدانية |
| BeamLab-Results-AR.html | مطابقة نتائج المحاكاة |
| Antenna-Control-Lab-AR.html | مراجعة أدوات التحكم |
| Antenna-Proposal-AR.pdf | مقارنة المتطلبات |

## توزيع المكتبة السابقة على مراحل الخطة

يحفظ [السجل الأصلي](reference-v24.0.2/reference-register.csv) الرابط ومصدره ونطاق المعاينة وملاحظات الترخيص. لا يتغير ترقيمه. التصنيف التالي توجيه للمراجعة فقط.

| المداخل | المجال | المرحلة | التحقق |
| --- | --- | --- | --- |
| [R001](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L2-L2) | وثيقة توجيه المالك | 0 | T01–T16 |
| [R002–R015](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L3-L16) | RADIUS والفوترة والكروت | 0، 1، 5 | T02 وT05 وT09 |
| [R016–R018](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L17-L19) | المراقبة وStarlink | 2، 5 | T09 وT14 |
| [R019–R027](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L20-L28) | الألياف ومراقبة SNMP | 2، 5 | T07 وT09 |
| [R028](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L29-L29) | مصدر تاريخي | 0 | T12 |
| [R029–R031](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L30-L32) | تكامل الشبكات | 2، 5 | T09 |
| [R032–R035](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L33-L36) | المحاسبة ومعايير RADIUS | 2، 5 | D19 وT09 |
| [R036–R037](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L37-L38) | البيانات | 1، 3 | D09 وD22–D24 |
| [R038–R040](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L39-L41) | بنية الويب | 1، 4 | D06 وD29 |
| [R041](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L42-L42) | التخزين المؤقت | 3 | T13 |
| [R042–R043](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L43-L44) | الجوال | 4، 5 | T03 وT04 |
| [R044–R049](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L45-L50) | التثبيت والتحديث | 5 | T11 وT12 |
| [R050–R053](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L51-L54) | الأمان والشبكات | 1، 5 | T01 وT09 |
| [R054–R056](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L55-L57) | المراقبة | 2، 5 | T09 وT10 |
| [R057](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L58-L58) | إتاحة الواجهة | 4 | D27 |
| [R058–R063](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L59-L64) | الفوترة | 1 | T05 |
| [R064–R071](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L65-L72) | تكامل الراوترات | 2، 5 | T09 |
| [R072–R077](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L73-L78) | الألياف | 2، 5 | T07 وT09 |
| [R078–R090](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L79-L91) | مراقبة الشبكة | 2، 5 | T09 وT10 |
| [R091–R098](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L92-L99) | الطباعة والقوالب | 4، 5 | T04 |
| [R099–R107](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L100-L108) | الويب | 4 | T15 |
| [R108–R115](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L109-L116) | الجوال | 4، 5 | T03 وT06–T08 |
| [R116–R125](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L117-L126) | الأمان وVPN | 5 | T01 وT09 |
| [R126–R132](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L127-L133) | البيانات والأداء | 3 | T14 |
| [R133–R144](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L134-L145) | التحديث وعقود الخدمات | 0، 5 | T12 |
| [R145–R156](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L146-L157) | مقارنة منصات الفوترة | 1 | T05 |
| [R157–R162](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L158-L163) | تكامل الراوترات | 5 | T09 |
| [R163–R170](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L164-L171) | قياس الحركة | 2، 3 | D19 وD20 |
| [R171–R172](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L172-L173) | الفوترة | 1 | T05 |
| [R173–R186](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L174-L187) | الكروت والطباعة | 4، 5 | T02 وT04 |
| [R187–R189](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L188-L190) | المراقبة والتكامل | 5 | T09 |
| [R190–R195](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L191-L196) | أرشيف المشروع | 0 | T12 |
| [R196–R201](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L197-L202) | RADIUS | 2، 5 | T09 |
| [R202–R204](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L203-L205) | التحقق من إصدارات التحديث | 5 | T12 |
| [R205](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L206-L206) | FreeRADIUS | 2، 5 | T09 |
| [R206](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L207-L207) | الاستعادة | 5 | T11 |
| [R207](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L208-L208) | المعاملات | 1 | D09 |
| [R208](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L209-L209) | الراوترات | 5 | T09 |
| [R209–R213](https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/3c563487d90ec9156cc88a8edff5c1337253f24b/docs/reference-v24.0.2/reference-register.csv#L210-L214) | قياسات الشبكات | 2، 5 | T07 وT09 |

## أثر القراءة في سجلات المشروع

| المرجع أو ملف التحقق | بصمة ملف Git عند المعاينة | بيان الترخيص للمستودع إن توفر |
| --- | --- | --- |
| [mikrotikscript/salfanet-radius](https://github.com/mikrotikscript/salfanet-radius/blob/master/README.md) | `43a472a262f593e9f7499fe85bf4324873324c2e` | غير محدد |
| [hotspotbilling/phpnuxbill](https://github.com/hotspotbilling/phpnuxbill/blob/master/README.md) | `b3cd72949b521ced08306992126bc8141d4e6e86` | GPL-2.0 |
| [lirantal/daloradius](https://github.com/lirantal/daloradius/blob/master/README.md) | `9d1007248415a2d459978da8c3238ec3f09fac92` | GPL-2.0 |
| [laksa19/mikhmonv3](https://github.com/laksa19/mikhmonv3/blob/master/README.md) | `82bcb9ff3bb98e07bb8b730763d09bf8f145a4ae` | GPL-2.0 |
| [OWASP/owasp-masvs](https://github.com/OWASP/masvs/blob/master/README.md) | `1971f6e539403e5d8b5505bd92c4e1bf22976f79` | CC-BY-SA-4.0 |
| [OWASP/API-Security](https://github.com/OWASP/API-Security/blob/master/README.md) | `eae8fa32dc6bceedaa1fceea09577e4659585292` | NOASSERTION |
| [android/connectivity-samples](https://github.com/android/connectivity-samples/blob/main/README.md) | `41b76ede0c9cb88b7dbd4260422a396a30e47b33` | Apache-2.0 |
| [prisma/docs](https://github.com/prisma/web/blob/main/apps/docs/content/docs/orm/v6/prisma-client/queries/transactions.mdx) | `c7e3e4901923545d7d31f0d4528b86a6bd57067b` | غير محدد |
| [TanStack/query](https://github.com/TanStack/query/blob/main/docs/framework/react/guides/infinite-queries.md) | `dccadec1a1b24e449d51d70e669f426b9fe774f4` | MIT |
| [TanStack · invalidation](https://github.com/TanStack/query/blob/main/docs/framework/react/guides/query-invalidation.md) | `3981b4d221a125f0cd6260229f1bbe913829680f` | وثيقة مرجعية |
| [TanStack · cancellation](https://github.com/TanStack/query/blob/main/docs/framework/react/guides/query-cancellation.md) | `fd32ce3d96327f3ba5194254799d0e5be98752a3` | وثيقة مرجعية |
| [Prisma · pagination](https://github.com/prisma/web/blob/main/apps/docs/content/docs/orm/v6/prisma-client/queries/pagination.mdx) | `82e59b23092d776ac4a901fdc34a7fbf920fc196` | وثيقة مرجعية |
| [Flutter · State](https://github.com/flutter/flutter/blob/master/packages/flutter/lib/src/widgets/framework.dart) | `fd26efbc922aef70396cccba0758052c67bdc5b9` | وثيقة مرجعية |
| [W3C · WCAG 2.2](https://github.com/w3c/wcag/blob/main/understanding/22/target-size-minimum.html) | `58d7cf1d64072ce4f6dcffb09b3322ed924c0d9a` | وثيقة مرجعية |
| [HTTP · safe methods](https://github.com/httpwg/http-core/blob/main/rfc9110.xml) | `08e100400c819548ea4aec262e2d4d78d18321fa` | وثيقة مرجعية |
| [MariaDB · EXPLAIN](https://github.com/MariaDB/mariadb-docs/blob/main/server/reference/sql-statements/administrative-sql-statements/analyze-and-explain-statements/explain.md) | `62d6804f22c0ff152bf2437c9c7d3d979bc6172d` | وثيقة مرجعية |
| [FreeRADIUS · accounting](https://github.com/FreeRADIUS/freeradius-server/blob/master/raddb/mods-config/sql/main/mysql/queries.conf) | `05e81dd1125a2e662b5ed92dfee52a243169b7aa` | وثيقة مرجعية |

يظهر مستودع عينات Android القديم مؤرشفًا. لا يعتمد وحده لتقرير صلاحيات أندرويد الحالية. راجع تراخيص مصادر الأنتينات وإصداراتها في [دراسة المصادر](antennas/REFERENCES.md).
