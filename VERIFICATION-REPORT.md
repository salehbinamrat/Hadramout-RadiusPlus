# نتائج تحقق المرشّح 24.0.2

أُجريت الاختبارات محليًا في 18 ديسمبر 2026 بالتوقيت العالمي. مرجع الشفرة المحلي بعد إصلاح الطباعة `cacee874ab68f789a22adb8d9b29e583d119eb18`. هويات Git خاصة بشجرة الاختبار. لم تُشغّل إجراءات بعيدة. [مقتطفات فعلية من النتائج](docs/verification-v24.0.2/test-excerpts.txt) و[مصفوفة 144 بندًا](MASTER-DEVELOPMENT-STATUS.md).

## نطاق التنفيذ

| المجال | النتيجة | نوع الدليل |
|---|---|---|
| الجذر | قبل التعديل 218 و115 و32 و228. بعده 222 و115 و32 و228 بالترتيب Node والهوية وTypeScript وVitest | تَنفَّذ المجموعات الأربع عبر scripts/test-local.mjs. ليست كل النتائج اختبارات تكامل |
| البناء | نجاح pnpm typecheck وبناء shared-types والخادم والواجهة. Next.js 16.3.5 | Linux x64 وNode 24.22.3 وpnpm 11.21.0 وGit 2.56.1 |
| التثبيت | فحص 75 سكربت shell نحويًا مع اختبارات الجاهزية وسلسلة الإصدارات المحلية وحالات رفض السيناريو وملكية السجل | لا systemd بوصفه PID 1 ولا مضيف KVM مؤهل. اختبارات سيناريوهات المختبر لا تثبت التثبيت الحقيقي |
| البيانات | Prisma validate وتسع هجرات وإعادة نشر بلا هجرات معلقة، ومقارنة بلا فرق. اختبار استعادة منفصل | MariaDB 11.8.10 في حاوية وبيانات اصطناعية |
| المحاسبة | فائز واحد في 12 محاولة تفعيل، وقيدان للتفعيل والعمولة. حجز واحد في 10 محاولات. 8 تسويات بإيصال واحد. حفظ المبلغ والوقت والطريقة. 40 قراءة مالية متزامنة مع 40 تغييرًا | قاعدة حقيقية، نطاق الراوتر وتوقيت Asia/Aden، دون بوابة حية |
| RADIUS | رفض مصدر آخر قبل الاستخدام. الأنماط الثلاثة وPPPoE عبر UDP مع Access-Accept وStart وInterim وStop مكرر ووصول متأخر وقيم 64 بت | FreeRADIUS 3.2.7 وradclient وPAP محليًا مع SQL وREST. لم يُستخدم RouterOS |
| التحديث | نجاح تجربة فشل ثم تراجع ثم نجاح وإعادة تحميل وسجل طلبات. تحقق منفصل من رفض العبث والتكرار | [حدود المشغّل المستبدل](PANEL-UPDATE-QUALIFICATION.md) |
| المتصفح | صفحة دخول عربية RTL على 393 و1440 بلا تجاوز أفقي. تدفقات الفاتورة والمحرر وحالات اللوحة في Chromium بواجهات API مختبرية | [هاتف](docs/verification-v24.0.2/login-393.png) و[حاسوب](docs/verification-v24.0.2/login-1440.png) من خادم الواجهة المحلي |
| الطباعة | ثلاث طرق دخول × A4 و58 و80 مم. لكل عينة صفحة واحدة ومحتوى داخل البطاقة وخط Cairo وصورة وسعر 500 ر.ي. فُك QR من كل PDF عند 203 dpi | حفظ قالب في MariaDB وتصدير Chromium وقراءة Poppler وjsQR. خارج النطاق الميكانيكي |
| التعافي | 150 جدولًا، تسع هجرات، ملفا عينة، ونجاة إيصال أحدث بقيمة 745 ر.ي | [ملخص وقياسات](DATA-PRESERVATION-REPORT.md) |

قبل إصلاح الطباعة لامست البطاقة الحافة اليمنى من الورق الحراري. فشل فحص الهامش، ثم نجح بعد التوسيط. قيس للبطاقة ذات عرض 48 مم هامش أفقي يقارب 5 مم على ورق 58 و16 مم على ورق 80. لا تُستنتج هذه المسافات لكل قالب أو طابعة. في تشغيل REST أولي انتهت مهلة البدء البارد. نجحت إعادة الاختبار عند جاهزية الخدمة. ظهر أيضًا فشل مؤقت في فرض ترتيب النسخ القديم بعد تقديم إيقاف الكتّاب على النسخ. صُحّح اختبار الترتيب ليُثبت إيقاف الكتّاب وحماية الفشل قبل التفريغ ثم مقارنة الأصول قبل التبديل.

أُعيد بناء الخادم بعد إصلاح هوامش الطباعة. أثناء جمع بيانات الصفحات ظهر تعذّر قراءة company عند توقف حاوية الاختبار. أُعيد تشغيل القاعدة، واكتمل البناء بنجاح. أكّد تشغيل الناتج المستقل لاحقًا الإصدار 24.0.2 وdbReady=true واجتياز اختبارات REST الثلاثة من جديد. ظهر 36 تحذيرًا في بناء الخادم عن تتبع الوصول الديناميكي للملفات، بما فيه مسارات APK وتحميل مكتبات وترميزات. شُغّلت حزم standalone محليًا مع ملفاتها اللازمة. قيس في البناء الأول نحو 307 MiB للخادم و77 MiB للواجهة. احتُفظ بملفات التشغيل من دون استثناءات عشوائية لإسكات التحذير. لا تدخل مجلدات البناء في أرشيف المصدر.

## أداء التجميع

كانت التجربة على مجموعة تتوزع بالتساوي على أربعة راوترات، بأسعار 0 و250 و500 و750 ر.ي. لكل حجم ثلاث جولات، في كل منها أربعة طلبات متزامنة، وعملية Node جديدة لكل طريقة. يقارن الجدول نقل الصفوف والتجميع داخل قاعدة البيانات بالنسخة نفسها. الزمن وسيط الجولات بالملّي ثانية والذاكرة ذروة RSS لعملية العميل بالميبيبايت. [نتائج الجولات وخطة EXPLAIN لاستعلام ممثل](docs/verification-v24.0.2/multi-router.jsonl).

| الكروت | زمن الصفوف | زمن التجميع | ذاكرة الصفوف | ذاكرة التجميع | الإجمالي المتطابق ر.ي | خطة الاستعلام |
|---:|---:|---:|---:|---:|---:|---|
| 1,000 | 32.99 | 204.54 | 78.1 | 80.5 | 375,000 | range |
| 10,000 | 189.29 | 282.85 | 94.0 | 75.8 | 3,750,000 | ALL |
| 50,000 | 504.58 | 294.07 | 147.0 | 76.4 | 18,750,000 | ALL |
| 100,000 | 814.10 | 248.73 | 193.1 | 76.1 | 37,500,000 | ALL |

عند 100,000 كرت انخفض وسيط الزمن من 814.10 إلى 248.73 ملّي ثانية وذروة الذاكرة من 193.1 إلى 76.1 MiB. كان التجميع أبطأ عند 1,000 و10,000. لم يُفرض فهرس ولم يُستنتج تحسّن مقارنةً بإصدار سابق. تتأثر الأزمنة بحرارة المخبأ والحمل المتزامن في بيئة مشتركة.

## تطبيقات Flutter

استُخدمت Flutter 3.47.9 وDart 3.13.7 وTemurin JDK 21.0.13.1 ومنصات Android 34 و35 و36 وأدوات البناء 35 و36 وNDK 27.0.12077973. صحّحت بيئة البناء بعد تعارض Gradle الأولي وغياب مترجم Java وبعض منصات المكونات. استعملت حزمة شهادات الثقة الخاصة بالنظام مع التحقق من TLS. اجتازت التطبيقات حل الأقفال مع enforce-lockfile بعد إعادة توليدها. تم تحليل Dart مع جعل التنبيهات المعلوماتية غير مانعة، وبقيت 10 ملاحظات منها convertHtml القديم. تحذيرات Flutter المستقبلية بشأن أدوات Android ما زالت قائمة.

| التطبيق | ناجح في الحزمة العامة | معلومات التحليل | بناء وفحص APK | رقم البناء |
|---|---:|---:|---|---:|
| admin_app | 151 | 3 | نجح وتحقق التوقيع التجريبي | 68 |
| agent_app | 29 | 4 | نجح وتحقق التوقيع التجريبي | 24 |
| collector_app | 34 | 1 | نجح وتحقق التوقيع التجريبي | 33 |
| customer_app | 81 | 1 | نجح وتحقق التوقيع التجريبي | 38 |
| technician_app | 18 | 1 | نجح وتحقق التوقيع التجريبي | 23 |

تضمن التشغيل العام 313 نجاحًا واختبار تكامل واحدًا مشروطًا تم تخطيه. شُغّل ذلك الاختبار لاحقًا بمفرده ونجح. فُحصت جلسة مستخدم اصطناعي عبر AuthProvider وواجهة HTTP فعلية بعد زرع اشتراك وفاتورة 250. تعطّل وسيط الاتصال وعاد، وبقيت آخر بيانات سليمة ونجحت إعادة التحميل. استُعيض عن مخزن الهاتف الآمن بذاكرة الاختبار. لم يُختبر جهاز Android أو توقيع توزيع. [بيان بصمات ملفات APK الفعلية](docs/verification-v24.0.2/android.json).

## إعادة تنفيذ الفحوص

هذه إجراءات مختبر مستقل. لا تشغّلها على بيانات قائمة. أخرج أدوات اختبارات المتصفح من تبعيات تشغيل الخادم. استخدم Chromium 156.0.8078.79 وPlaywright 1.66.1 وesbuild 0.28.2 وjsqr 1.4.0 وpngjs 7.0.0 وPoppler. عيّن CHROMIUM_PATH وNODE_PATH إلى متصفح المختبر وحزم أدوات الاختبار المعزولة. تحتاج اختبارات ESM لوجود الحزم في مسارها. شُغّلت ملفات المتصفح من مجلد الأدوات مع تمرير جذر المشروع. استعملت حسابات وأسرار عشوائية محلية، ولا تُضمّن تفريغ SQL أو ملفات البيئة في التسليم.

```bash
pnpm install --frozen-lockfile
pnpm --filter @salfanet/shared-types build
pnpm --filter @salfanet/backend exec prisma generate
pnpm test
pnpm typecheck
pnpm --filter @salfanet/backend build
pnpm --filter @salfanet/frontend build
node deploy/check-migration-history.mjs files
find frontend/vps-install deploy -type f -name '*.sh' -print0 | xargs -0 -n1 bash -n
bash scripts/v242-journal-lab.sh
for t in host-readiness-test lab-canonical-main-test lab-guest-readiness-test lab-independent-upgrade-chain-test
do
  bash "frontend/vps-install/safe-update/$t.sh"
done
```

للتجربة الأولى أنشئ hrdb من mariadb:11.8 بمنفذ 127.0.0.1:3394 إلى 3306 وقاعدة v24_test ومستخدم lab مع MARIADB_PASSWORD وMARIADB_ROOT_PASSWORD عشوائيين. في المضيف عيّن DATABASE_URL لعنوان loopback هذا ببيانات المختبر فقط. يتطلب اختبار الاستعادة حاوية محلية بالاسم المذكور ومقبس Docker المحلي. ابدأ الخادم من backend/.next/standalone/backend/server.js على 127.0.0.1:3001 مع SALFANET_APP_DIR لجذر المشروع وNEXTAUTH_SECRET عشوائي. ابدأ الواجهة المجهزة بملفات public و.next/static على 127.0.0.1:3700، وتحقق من /api/health أولًا.

```bash
export V24_DISPOSABLE_DB=yes
cd backend
pnpm exec prisma validate
pnpm exec prisma migrate deploy
pnpm exec prisma migrate deploy
pnpm exec prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script --exit-code
node --import tsx --test tests/v24-mariadb-live.ts
node --import tsx tests/v242-multi-router.ts
node tests/v24-radius-local.cjs
node --import tsx tests/v242-restore.cjs
for mode in same username_only different
do
  export V24_PRINT_MODE="$mode" V24_PRINT_DIR="$(mktemp -d)"
  node --conditions=react-server --import tsx tests/v24-print-live.cjs
  node tests/v24-print-browser.cjs
  node tests/v242-qr-export.cjs
done
cd ..
```

لتجربة السلك استُخدمت hrfr من freeradius/freeradius-server:3.2.7 وhrapp من node:24-bookworm-slim مع مكتبات OpenSSL 3 اللازمة. تشترك الحاويتان مع hrdb عبر `--network container:hrdb`. داخل الشبكة يوجّه عنوان قاعدة البيانات إلى المنفذ 3306 والخادم إلى 3001. استُعملت قوالب backend/freeradius-config/mods-available/{sql,rest} وsites-enabled/default مع استبدال اسم القاعدة والمستخدم وكلمة المرور في المختبر. اقتصر clients.conf على 127.0.0.1 وrequire_message_authenticator=yes، وسر مُولّد محفوظ داخل hrfr في /lab/client.key. شُغّل `freeradius -XC` ثم الخدمة ثم `node backend/tests/v242-radius-wire.cjs` من المضيف. لا يُنشر منفذ RADIUS خارجيًا.

لتجربة اللوحة يلزم إنشاء مستودع Git محلي معزول للنسخة الأصلية ثم المرشّح كالتزام تالٍ، وبناء النسخة السابقة في ../base والمراجعة الجديدة في جذر العمل. شُغّل `node scripts/v242-panel-lab.mjs "$BASELINE" "$TARGET"` بمعرّفات محلية كاملة من شجرتي العمل. تُحدّد التجربة صلاحية القاعدة والشبكة. استخدمت تجربة اللوحة الشفرة السابقة لإصلاح الهوامش الأخير، ولم تتغير ملفات اللوحة بعد اختبارها. تعمل اختبارات المتصفح المنفصلة بالأسماء update-panel-browser وvoucher-editor-browser وinvoice-arabic-browser داخل frontend/scripts.

لكل تطبيق من مجلده بعد تهيئة Android SDK وJDK وأدوات Gradle شُغّلت الأوامر أدناه، ثم قورنت النسخة ورقم البناء مع pubspec.yaml وفُحصت سلامة ZIP وشهادة Android Debug.

```bash
flutter pub get --enforce-lockfile
flutter analyze --no-pub --no-fatal-infos
flutter test --no-pub --reporter expanded
flutter build apk --debug --no-pub
apksigner verify --verbose --print-certs build/app/outputs/flutter-apk/app-debug.apk
aapt dump badging build/app/outputs/flutter-apk/app-debug.apk
```

لاختبار العميل استُخدمت حاوية مستقلة تمامًا بقاعدة hadramout_customer_lab على 127.0.0.1:3306. طُبّقت الهجرات التسع ثم بيانات backend/tests/customer-app-lab-seed.mjs الاصطناعية المعزولة حسب تعريف الاختبار. وُجّهت خدمة 3001 إلى هذه القاعدة وحدها. استخدمت عملية الاختبار محليًا متغير GITHUB_ACTIONS=true الذي تتطلبه العينة، دون إرسال أي عمل إلى GitHub. من mobile/customer_app شُغّل `HADRAMOUT_CUSTOMER_LAB=1 GITHUB_ACTIONS=true flutter test --no-pub --reporter expanded test/customer_backend_lab_test.dart`. لا يعني ذلك اجتياز مسار CI البعيد أو تحقق بصمة إصدار معتمد.
