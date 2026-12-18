# R01–R05-A — إصلاح تعريف CI ومنع فشل ما قبل التشغيل
الرأس المرجعي 141d726fa3c48ef75457f9db1f2ae4d50da37a5b. التشغيل 49103890617: failure بلا وظائف؛ الأربعة الأخرى ناجحة (49103897260، 49103897254، 49103897263، 49103897266).
## السبب الجذري
خطأ أضيف في الدفعة السابقة: jobs.schema-baseline-lab.env استعمل job.services.mariadb.id رغم عدم إتاحة job context في jobs.<job_id>.env. نقل المتغير إلى steps.env الذي يدعم job context؛ لا تغيير DB credentials أو شروط القبول. المرجع الرسمي: https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#context-availability .
## الوقاية
- مسار مستقل CI workflow validation في كل PR، يستخدم actionlint المثبت بالإصدار 1.7.7 لفحص check-web وتعريف المسار نفسه، إضافة bash -n للملفات الثلاثة. المرجع https://github.com/rhysd/actionlint . استقلاله يكشف خطأ تعريف check-web حتى إذا لم يبدأ. لا يدعي تدقيق جميع workflows أو ShellCheck؛ يتعين احتساب المسار الجديد ضمن شروط الدمج.
- الاحتفاظ بأثر المختبر وبصمة SQL قبل التطبيق، وتحميل النتائج التشخيصية حتى عند الفشل؛ النجاح ما زال مشروطًا بكل اختبارات قاعدة البيانات، لا continue-on-error.
- لا اعتماد baseline أو تغيير التاريخ أو حذف اختبارات. تبقى مشكلة التوافق signed/unsigned وملفا اختبار 0_init وثلاثة مختبرات الترقية القديمة مفتوحة.
- لم تُشغّل المختبرات السابقة بسبب خطأ التعريف، ولم تُشغّل الجديدة قبل الرفع. لا اعتماد أو دمج أو نشر.
