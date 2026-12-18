# R01 / R02 — إصلاح فشل الاستيراد الأول
- الرأس المرجعي: 96237605e41c54ad7363c9510aa50b0833d60be8.
- APK: فشل shared_ui / Analyze بسبب curly_braces_in_flow_control_structures في hadramout_connection.dart. تصحيح بنيوي بلا تغيير منطق التحقق.
- مختبر المشترك: فشل Turbopack لاستيراد isSecureRequest المفقودة من portal-cookie.ts في مساري المحصل والفني. استعادة الدالة مع Secure إلزامي في الإنتاج وعدم قراءة رؤوس Proxy غير الموثوقة، والإبقاء على أسماء الكوكيز الحالية.
- إضافة اختبار سلوكي لسياسة Secure في الإنتاج والتطوير، ضمن مجموعة الاختبارات التي يشغلها CI أصلًا.
- محليًا على النسخة المستوردة بعد الإصلاح: 38/38 في مجموعات P0 والسياسة والأمان؛ اختبار التصدير الجديد فشل قبل الإصلاح. لا Flutter SDK أو بناء Next.js كامل محليًا؛ نتائج GitHub الجديدة لازمة.
- المرجعية المباشرة: عقد portal-cookie.ts الحالي وسجلات GitHub Actions. المحافظة على مبدأ عزل المصادقة الموثق سابقًا في RADIUS2_REFERENCE_REPORT_AR.md (OpenWISP RADIUS وISPGrid)، دون ادعاء مراجعة جديدة لشفرة upstream أو نقلها.
- لا دمج ولا اعتماد إنتاجي قبل نجاح جميع الفحوص على الرأس الجديد.
- الأدلة: https://github.com/salehbinamrat/Hadramout-Radius2/actions/runs/49091158384 و https://github.com/salehbinamrat/Hadramout-Radius2/actions/runs/49091158291
