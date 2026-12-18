# R01–R05-A — مختبر الترقية الكامل المستقل
الدورة 49138961243 أثبتت سلسلة النقل والهوية وحالات الرفض، artifact 16687060125؛ فحوص 49138961245 القصيرة ناجحة، reboot جارٍ عند تجهيز الدفعة. مختبرا التاريخ القديم لا يزالان مطلوبين.
- سيناريو independent-full: خط أساس 3cb06bd، worker target 5c3ef5e، panel target CI checkout HEAD. نقل bundle المتحقق منه إلى VM مع manifest، mirror مملوك root للقراءة فقط، مطابقة SHA256 وtree قبل استخدامه. wrapper Git في VM وحده عبر dpkg-divert؛ يعيد توجيه clone/fetch المعتمدين للمصدر المحلي ويحافظ على origin الحقيقي في config، ويرفض push ومصدرًا آخر. لا تعديل worker/bootstrap/API أو تخفيف شروطها.
- نفس إعادة التشغيل الثلاثة، الاستعادة، فحص host readiness، رفض digest خاطئ، تشغيل العامل الحقيقي، backup/restore، بيانات الأعمال، ثم طلب الترقية عبر API الإداري الحقيقي والتحقق من النسخة الجديدة وبياناتها. الموافقة والنقل مختبريان؛ ليس server-approved ولا إثبات GitHub main الحقيقي.
- artifact مستقل صريح gitTransport=local-bundle-fixture، productionApproved=false، تحقق المضيف من commit/tree/archive. لا يستبدل مختبري التاريخ أو يمنح الدمج. الفحص الجديد جزء من حاجات release evidence. timeout 330 دقيقة لتغطية ثلاثة builds مع TCG، لا قياس سرعة جديد.
- مرجعيات المصدر السابق موثقة في التقرير، مبدأ Git scoped rewrite تحقق محليًا بمستودع تجريبي فقط. اختبارات الدفعة الفعلية تنتظر CI. لا إنتاج أو دمج.

## مراجعة قبل الرفع
فشل اختبار نقل Git عند اختلاف المالك (exit 128، dubious ownership) محليًا رغم نجاح الاختبار المعتاد. أضيف config مخصص للمرآة المملوكة للجذر، صلاحية قراءة فقط، scoped invocation، واختبار بحساب غير مميز وبيئة worker نفسها. جرى إثبات حل clone محليًا؛ فحص clone/fetch المتكامل سيعاد في CI. لا safe.directory wildcard ولا تعديل إنتاجي.
