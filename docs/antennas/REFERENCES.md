# دراسة المصادر المتاحة قبل التنفيذ

استُعلم عن بيانات المستودعات وآخر نشر متاح وقُرئت ملفات منتقاة من الفروع الافتراضية. الجدول يثبّت مراجعة الكود وقت الفحص، وقد تختلف عن الوسم المنشور. الترخيص بحسب بيانات GitHub، والشرطة تعني عدم تأكد البيان أو غياب إصدار منشور. لم تُنسخ تطبيقات خارجية.

| المرجع | HEAD | أحدث نشر ظاهر | الترخيص | القرار |
|---|---|---|---|---|
| [services-isp](https://github.com/GeiserX/services-isp/tree/40cab338c23d5d234cc8d77dba493096ff1df0df) | 40cab338c | v1.0.0 | GPL-3.0 | فصل mca-status عن إدارة الجهاز |
| [fyp-signal-monitor](https://github.com/Szymon-Kozak/fyp-signal-monitor/tree/924992965c564d835d36d01096d1c35db2162e09) | 924992965 | — | — | قراءة قائمة wstalist دون تبنّي قبول المفاتيح تلقائيًا |
| [uisp-extended](https://github.com/ocolin/uisp-extended/tree/097953d35613f1115375f37a6f781d4d7166fabc) | 097953d35 | — | MIT | مصدر board.name وboard.model وعائلة الإصدار. تجنب إجراءات تغيير كلمات المرور |
| [librenms](https://github.com/librenms/librenms/tree/712f53415fc87a8a83ea44480ef5d1bf86558985) | 712f53415 | 26.12.2 | NOASSERTION | تمييز فهرس واجهة Ubiquiti وإشارة dBm والضوضاء عن جودة الربط |
| [oxidized](https://github.com/ytti/oxidized/tree/2b961f1d2b469c2e66c944cd7e7fa1bbb1bda7c7) | 2b961f1d2 | 1.0.0 | Apache-2.0 | تسرب أسرار متعددة في system.cfg، وتغطية النموذج القديم محدودة |
| [pyubiquiti](https://github.com/dannielperez/pyubiquiti/tree/a32c45d9e7fea86c63fa8842f15ef7d216220663) | a32c45d9e | — | MIT | status.cgi قد يعيد صفحة دخول بحالة HTTP 200، لذا يلزم التحقق من المحتوى |
| [prometheus](https://github.com/prometheus/prometheus/tree/032e10b20723050d460ef9c273c4321e5af207b5) | 032e10b20 | v3.17.0 | Apache-2.0 | المعدل من الفروق الزمنية وحالات التصفير |
| [snmp_exporter](https://github.com/prometheus/snmp_exporter/tree/c2ae9f7ce91e7e3b0c5127ec6f4eddf142c9833d) | c2ae9f7ce | v0.31.0 | Apache-2.0 | فصل إعدادات الاعتماد عن الجهاز وتخصيص فهرس MIB |
| [alertmanager](https://github.com/prometheus/alertmanager/tree/448acfea2e7a9ac15e4b2d678a7e5e6e552e1700) | 448acfea2 | v0.35.1 | Apache-2.0 | التجميع والتأخير ومنع التكرار |
| [grafana](https://github.com/grafana/grafana/tree/245bff35ca89776c537c1ed55b659210c4298789) | 245bff35c | v13.4.0 | AGPL-3.0 | تمثيل الزمن والقيم الناقصة كسلاسل مستقلة |
| [pywisp](https://github.com/emibcn/pywisp/tree/623c59d4e2ee0bf1f3d1012f2ca53ecb0f97ab8f) | 623c59d4e | v0.0.9 | GPL-3.0 | حصر قدرات كل فئة جهاز |
| [airos-config](https://github.com/euphdk/airos-config/tree/291dcef02a4bf6dc55f94c4ee29e9ca71bf7fbfd) | 291dcef02 | — | — | أرشفة الإعدادات دون تشغيل وصفات التعديل القديمة |
| [UBNT-AirOS](https://github.com/ITJamie/UBNT-AirOS/tree/8d2d4584118467bcae930621dfe6fac69b200883) | 8d2d45841 | v0.1 | GPL-3.0 | مسارات CGI تاريخية لا تثبت صلاحية الواجهة الحديثة |
| [Monitoring-AirOs](https://github.com/Kalarumeth/Monitoring-AirOs/tree/9a8f4ec8c58cfd87f3e33c4110fc3be0e2215d00) | 9a8f4ec8c | v1.0 | MIT | الفصل بين حالات القياس والخطأ في مراقبة airOS |
| [paramiko](https://github.com/paramiko/paramiko/tree/e93073265bd7d3347ccf9f04fc1d37708edf5ea2) | e93073265 | — | LGPL-2.1 | رفض البصمات غير المعروفة ومهلات الاتصال |
| [phpseclib](https://github.com/phpseclib/phpseclib/tree/a9f92733e9dcaa901df0ab9c243c92017677b491) | a9f92733e | 4.0.4 | MIT | إدارة دورة جلسة SSH وحدود القراءة |
| [ASVS](https://github.com/OWASP/ASVS/tree/55c2dab2cbfc9b80c8e838c114febf3b9dea733d) | 55c2dab2c | latest | CC-BY-SA-4.0 | مطابقة الشهادة والهوية وضبط التفويض في الخادم |
| [ssh2](https://github.com/mscdex/ssh2/tree/5b50c54565fd3363d7f62a00a94107b0fd234dea) | 5b50c5456 | — | MIT | اعتمادية موجودة في المشروع. التحقق من البصمة قبل المصادقة وقنوات exec مقيدة |

- [UBNT-AirMAX-MIB](https://github.com/librenms/librenms/blob/master/mibs/ubnt/UBNT-AirMAX-MIB) مع UBNT-MIB يحددان مساري الإشارة والضوضاء تحت 41112.1.4.5.1، ولا يجوز افتراض فهرس واحد لكل الأجهزة.
- [قالب Zabbix الرسمي](https://github.com/zabbix/zabbix/tree/master/templates/net/ubiquiti_airos_snmp) يوضح فصل فحص الموارد والتوفر عن قياسات الراديو. روجع القالب في المستودع بدل صفحة التكامل المحجوبة.
- [دليل OWASP لمنع SSRF](https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.md) يدعم تقييد الوجهة والمنافذ والتحقق من العنوان بعد الحل ومنع التحويل.
- أعاد وكيل الشبكة 403 لصفحات UISP ومركز المساعدة ودليل airOS 8 وتنزيلات Ubiquiti وSplynx وصفحتي Zabbix وOWASP الرئيسيتين ونصوص RFC. لم يثبت أحدث إصدار عتاد أو مطابقة airOS 8.7.22. يتطلب UISP عنوان خادم موثوقًا ونطاق صلاحيات قراءة ومطابقة Device ID بمالك الشبكة قبل التكامل. لا اعتماد على وجوده.
- تجنّب إضافة مكتبة اتصال أخرى. استخدم ssh2 المتاح مع Node وعميل Net-SNMP من النظام عند توافره، وواجهات Node القياسية. لا تمنح المراجعة البرمجية إذن تشغيل ميداني.

## مراجعة الاعتماديات المباشرة

فُحصت تنبيهات GitHub المنشورة لنسخ npm المستخدمة في موصلات الوحدة. لم يعد الاستعلام عند الفحص بنتائج مباشرة لـ ssh2@1.17.0 وweb-push@3.6.7 و@prisma/client@6.19.3. ظهر [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) لنسخة Zod 4.4.3 المشتركة في الخادم. رُفع الحد الأدنى والقفل إلى 4.6.6، أول إصدار مصحّح بحسب النشرة، وتحققنا من تطابق بصمة الحزمة مع سجل npm. لم يظهر تنبيه مباشر لهذا الإصدار وقت الاستعلام. قُيّدت قوائم إعدادات الإدارة قبل التحليل إلى 1024 نطاقًا و32 منفذًا لكل بروتوكول. لا تمثل هذه المراجعة الفردية مسحًا لكل اعتماد عابر أو ضمانًا بغياب الثغرات.

## مراجعة الإصلاحات في المسودة 46

رُوجعت نسخ محددة من المراجع التالية للتحقق من القرارات البرمجية. يظل قبول العتاد والإصدار مرتبطًا بقياس ميداني مستقل.

- فحص الصلاحيات في كل طلب وحدود وجهات الإدارة وفق [OWASP Authorization](https://github.com/OWASP/CheatSheetSeries/blob/e87325e273ef8f1b602b3ad3faddb14d33b8c392/cheatsheets/Authorization_Cheat_Sheet.md) و[SSRF Prevention](https://github.com/OWASP/CheatSheetSeries/blob/e87325e273ef8f1b602b3ad3faddb14d33b8c392/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.md).
- تجميع الأعطال وإلغاء الإشعارات العابرة والاحتفاظ بسياق التعافي وفق [Alertmanager](https://github.com/prometheus/alertmanager/blob/448acfea2e7a9ac15e4b2d678a7e5e6e552e1700/docs/configuration.md) و[Grafana](https://github.com/grafana/grafana/blob/245bff35ca89776c537c1ed55b659210c4298789/docs/sources/alerting/fundamentals/notifications/group-alert-notifications.md) و[Prometheus](https://github.com/prometheus/docs/blob/2397028e2a89442aa38efd02d61b3c7cdff32b96/docs/practices/alerting.md).
- تثبيت الحدث مع الحالة وإعادة المحاولة والتمييز بين قبول الخدمة ومشاهدة الرسالة وفق [AWS Transactional Outbox](https://github.com/aws-samples/transactional-outbox-pattern/blob/6c2a614c13e0e2a155294ef3756c947461530ec1/README.md) و[Web Push](https://github.com/web-push-libs/web-push/blob/5cecd530ab2a0fc1ac45210232392c8c6877b01f/README.md) و[Prisma transactions](https://github.com/prisma/docs/blob/9286fc3b792e895c91985340dfd87c0502b467eb/apps/docs/content/docs/orm/v6/prisma-client/queries/transactions.mdx).
- حد فهرس الراديو وتفسير القياس والوقت والعدادات وفق [UBNT-AirMAX-MIB](https://github.com/librenms/librenms/blob/712f53415fc87a8a83ea44480ef5d1bf86558985/mibs/ubnt/UBNT-AirMAX-MIB) و[IF-MIB](https://github.com/librenms/librenms/blob/712f53415fc87a8a83ea44480ef5d1bf86558985/mibs/IF-MIB) و[SNMPv2-MIB](https://github.com/librenms/librenms/blob/712f53415fc87a8a83ea44480ef5d1bf86558985/mibs/SNMPv2-MIB) و[Zabbix airOS](https://github.com/zabbix/zabbix/blob/bb5adc46383e147f6d13825873ff6d2874e67c5d/templates/net/ubiquiti_airos_snmp/template_net_ubiquiti_airos_snmp.yaml) و[Prometheus functions](https://github.com/prometheus/prometheus/blob/032e10b20723050d460ef9c273c4321e5af207b5/docs/querying/functions.md).
- استخدام setNoDelay وقنوات exec المقيدة وفق [ssh2](https://github.com/mscdex/ssh2/blob/5b50c54565fd3363d7f62a00a94107b0fd234dea/README.md).
- التحقق المستقل من المخطط قبل التوسيع وإعادة فحصه بعده، لأن migrate deploy لا يكشف الانحراف وفق [Prisma Migrate v6](https://github.com/prisma/docs/blob/9286fc3b792e895c91985340dfd87c0502b467eb/apps/docs/content/docs/orm/v6/prisma-migrate/workflows/development-and-production.mdx#L90-L116) و[MariaDB CREATE TABLE](https://github.com/MariaDB/mariadb-docs/blob/884eb34627ac4942c18e3612c937300365557efd/server/reference/sql-statements/data-definition/create/create-table.md).
