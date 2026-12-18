# R01–R05-A — قبول صلاحيات الترقية وفحصها المبكر
المالك طلب الدمج والاستمرار. PR #1 الرأس c3bbe00e2e276e949a12c79c15c942260bbc7db8، خمسة workflows ناجحة، web 49138961245 جارٍ، مختبران تاريخيان فاشلان؛ لا دمج. سلسلة الالتزامات المجهزة 845805e → 470f939 → aa2c945. 
- إعادة اختبار محلي مطابق للبصمات: lab-git-transport.sh وlab-git-transport-test.sh، Git 2.47.3، bash -n ثم --root-owned، نجح clone/fetch والمصدر البديل/push المرفوضان، mirror وconfig للقراءة فقط بحساب nobody. ليس اختبار Debian الكامل.
- توسعة fixture API الحقيقي: GET/POST المجهول، جلسة قديمة بعد خفض الدور VIEWER أو isActive=false، cross-site POST، SHA مختصر. قبل الطلب وبعد الرفض تطابق حالة العامل. إعادة دور وحالة حساب fixture فقط، ثم اختبار البصمة الخاطئة والطلب والتكرار والتحقق من النتيجة كما كان.
- فحوص النقل والأدلة وdispatch وsyntax داخل وظيفة independent-full قبل QEMU، إضافة إلى CI validation؛ لا حذف فحوص. النتيجة الجديدة لم تختبر بعد. مرجعيات المصدر السابق مع البصمات في RADIUS2_REFERENCE_REPORT_AR.md.
- لا تغيير production worker أو API أو قاعدة الإنتاج، لا اعتماد server-approved. استكمال المختبر المعزول وmain الحقيقي والقبول الميداني ضروري.
