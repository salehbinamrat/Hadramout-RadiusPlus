# عقد ربط التطبيقات — API v1

- `GET /api/public/mobile-connection?role=admin|customer|agent|collector|technician` — عام محدود المحاولات، بلا بيانات حسابات. 400 لدور غير صالح، 429 لتجاوز المعدل، 503 عند فشل استعلامات الخدمة. استجابة النجاح: `success`, `product=hadramout-radius`, `apiVersion=1`, `serverVersion`, `role`, `companyName`, `databaseReady`, `loginConfigured`, `loginVerified=false`. وجود سجل تهيئة OTP ومزود نشط ليس إثبات إرسال OTP. يتأكد تطبيق الإدارة أيضًا من `/api/auth/csrf`.
- `POST /api/admin/mobile-connection` — إذن `settings.view`، جسم `{origin}`، يقبل أصل HTTPS فقط، يولد QR وبيانات الربط محليًا؛ لا يستعلم من العنوان المدخل ولا يضع أسرارًا داخله. لا يشهد أن هذا العنوان قابل للوصول.
- نص الربط JSON يتضمن `product`, `apiVersion`, `origin` فقط. التطبيق يتحقق من البيانات والتوافق ويطلب موافقة المستخدم.
- `POST /api/customer/auth/login`: `identifier` مع `password` عند تعطيل OTP (اسم مستخدم PPPoE)، أو معرف/هاتف عند تفعيله لإكمال `/api/customer/auth/send-otp` ثم `/api/customer/auth/verify-otp`. `bypass-login` يرفض الطلب. لا يمنح خطوة طلب OTP جلسة.
- `POST /api/agent/login` ثم `/api/agent/verify-otp`: تهيئة OTP إلزامية. خمسة تخمينات لكل تحدٍ، تحديات محدودة، HMAC بمفتاح الخادم، نطاق منفصل لكل دور. لا ترسل بيانات الاعتماد في QR أو إلى عنوان آخر؛ لا تتبع إعادة توجيه HTTP في عميل API. تطبيقات الإدارة/المحصل/الفني تبقى على عقود المصادقة الحالية.
- لا تغيير لمخطط Prisma؛ تستخدم تحديات OTP جدول الجلسات الحالي مع معرف مالك مسبوق بالدور. تتطلب قبولًا على MariaDB حقيقية؛ تحديات OTP القديمة غير قابلة للاستخدام ويجب طلب رمز جديد. يبقى إصدار النظام 1.1.0 ونسخة العقد 1 مستقلين؛ لا ترقية تلقائية من 5.x هنا.

الأرقام أو الأسماء المستعملة في الاختبارات اصطناعية ومعزولة. لا تنقلها إلى إنتاج.
