# Canonical main qualification — قبل اعتماد server-approved
مرجع: Hadramout-RADUIS/main full-worker وpanel guest (بصمات في تقرير المرجعيات). المختبر السابق 49152413981 أثبت الترقية بنقل Git مختبري وموافقة مختبرية. هذا التطوير يزيل استبدال نقل Git في سيناريوهين إضافيين فقط على main، وليس الموافقة.
- canonical-full: Node24، 3cb06bd -> 5c3ef5e -> exact main SHA؛ ثلاثة إقلاعات، العامل الحقيقي واللوحة.
- canonical-current: Node22، 3cb06bd -> exact main SHA؛ ثلاثة إقلاعات، bootstrap، رفض بصمة خاطئة، التحديث الصحيح من API الإدارة دون طلب طرفية صحيح.
- تحقق main عبر HTTPS قبل وبعد المختبر، رفض PR والفرع الآخر، منع المرآة وGit diversion وURL rewrite، إعادة حساب archive وtree. لا نشر عند تغيير main. كل من المختبرين مستقل ويجب أن ينجح.
- نتائج CI للـPR تظل إلزامية. مسار canonical يعمل فقط بعد الدمج على main أو تشغيل يدوي عليه. لا يعتبر report واحد أو fixture approval إذنًا للإنتاج. لا تغيير لمحرك الإنتاج أو قاعدة البيانات أو بيانات Dell. يبقى التأهيل الميداني ونشر بيان موافقة موثق مستقل مطلوبين.
