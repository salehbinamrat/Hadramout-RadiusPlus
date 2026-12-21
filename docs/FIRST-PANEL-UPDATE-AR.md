# أول تحديث من لوحة حضرموت لتثبيت قائم

ينطبق هذا المسار على النسخة 24.0.4 ذات البصمة الكاملة
`b1bcfcf23168a390ccb68dda8ad1a0102798dabc`.
تحقق من البصمة الكاملة قبل المتابعة. لا يُعاد تنصيب التطبيق، ولا تُحدَّث ملفات التطبيق العاملة بواسطة Git. بعد دمج أدوات 24.0.5 يمكن الحصول عليها من main في مجلدين منفصلين للمراجعة.

## 1. فحص الجهاز المخصص للخادم

نفّذ على Debian بحساب الإدارة. لا تتضمن المخرجات كلمة مرور أو مفتاح RADIUS.

```bash
sudo -u salfanet git -C /var/www/salfanet-radius rev-parse HEAD
timedatectl status
getent hosts github.com
sudo -u salfanet env GIT_TERMINAL_PROMPT=0 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 timeout 20 git -C /var/www/salfanet-radius -c http.followRedirects=false ls-remote --exit-code https://github.com/salehbinamrat/Hadramout-RadiusPlus.git refs/heads/main
df -h /var/www /var/lib
```

يجب أن يعرض الأمر الرابع بصمة main. عند فشله عالج حل الأسماء والوقت وشهادات HTTPS ووصول حساب الخدمة إلى GitHub عبر 443. لا تعطل التحقق من الشهادة. راجع المساحة اللازمة للنسخ على الجهاز. من الطبيعي تعذّر قراءتها قبل إنشاء مسار المشرف.

## 2. تجهيز الناشر مرة واحدة

على جهاز Linux موثوق منفصل عن الخدمة أو بيئة إقلاع معزولة على الجهاز نفسه، استخدم حسابًا عاديًا مع OpenSSL 3 وGit وNode 22.6 أو أحدث. احتفظ بالمفتاح الخاص المشفر على وسيط منفصل عن نظام التشغيل الخادم. لا ترفع المفتاح أو عبارته إلى GitHub أو لوحة الإدارة. احفظ نسخة احتياطية آمنة منه. شغّل init مرة واحدة فقط.

```bash
git clone --branch main --single-branch --no-tags https://github.com/salehbinamrat/Hadramout-RadiusPlus.git "$HOME/radiusplus-publisher"
cd "$HOME/radiusplus-publisher"
BASE=b1bcfcf23168a390ccb68dda8ad1a0102798dabc
KEYS="$HOME/radiusplus-keys"
OUT="$HOME/radiusplus-install-permit"
bash scripts/radiusplus-publisher.sh init "$KEYS"
bash scripts/first-panel-update.sh authorize "$BASE" "$KEYS" "$OUT"
```

سجّل بصمة SHA256 للمفتاح العام عبر قناة منفصلة. انسخ إلى الخادم مجلد الإذن فقط، بمحتوياته الثلاثة publisher.pem وinstall.sig وexpires. الإذن صالح سبعة أيام لبصمة التثبيت المحددة. عند انتهاء صلاحيته أعد authorize بالمفتاح نفسه إلى مجلد جديد. لا يجيز هذا الإذن تحديثًا أو إعادة تشغيل.

## 3. تثبيت المشرف وأداة المزامنة

ضع مجلد الإذن تحت /root/radiusplus-install-permit. على الخادم استنسخ نسخة مراجعة جديدة بصلاحية المسؤول، وراجع مصدرها وبصمتها قبل التنفيذ.

```bash
sudo git clone --branch main --single-branch --no-tags https://github.com/salehbinamrat/Hadramout-RadiusPlus.git /root/radiusplus-review
sudo git -C /root/radiusplus-review rev-parse HEAD
BASE=b1bcfcf23168a390ccb68dda8ad1a0102798dabc
read -r -p 'Publisher SHA256  ' PIN
sudo bash /root/radiusplus-review/scripts/first-panel-update.sh enroll "$BASE" /root/radiusplus-install-permit "$PIN"
```

يفحص الأمر Git بحساب الخدمة، ويتحقق من إذن البصمة القديمة في نسخة مرحلية ومن تطابق المشرف مع التطبيق المثبّت. يثبت أداة NAS من نسخة المراجعة الحالية. لا يشغّل التحديث. عند نجاحه اختر موعد صيانة لإعادة إقلاع الجهاز. لا تعِد الإقلاع أثناء الخدمة. بعد الإقلاع افحص النتيجة.

```bash
sudo bash /root/radiusplus-review/frontend/vps-install/install-radiusplus-debian.sh --check-updates
```

إذا كان المشرف مجهزًا سابقًا فلا تنشئ مفتاحًا جديدًا. يثبت المسؤول أداة NAS وحدها من نسخة المراجعة الموثوقة باستخدام
`sudo bash /root/radiusplus-review/frontend/vps-install/install-nas-sync.sh salfanet`.
لا يمنح حساب التطبيق حق كتابة مجلد FreeRADIUS.

## 4. اعتماد الإصدار وتثبيته

اتبع [دليل التوقيع والنشر](RADIUSPLUS-APPROVAL-AR.md) من جهاز الناشر بعد اجتياز فحوص main واختبار الترقية والاسترجاع على نسخة Debian معزولة وقبول المالك لنتيجة المختبر. يجب أن يطابق أساس التوقيع بصمة جهازك، والهدف بصمة الدمج المختبرة. ينشر الناشر البيان الموقّع باسم hadramout-server-update.json مع وسم server-approved. وسم بلا بيان موقّع لن يتيح التحديث.

من لوحة الإدارة، افتح «تحديث حضرموت راديوس» ثم «التحقق من التحديثات». احفظ نسخة خارجية قبل بدء الصيانة. راجع [دليل الاسترجاع](../ROLLBACK_GUIDE.md) عند الحاجة. لا تتغير قاعدة البيانات أو ملفات المشرف المحمية في هذا الإصدار.

## 5. التحقق من دخول الكروت بعد التحديث

راجع عنوان المصدر NAS لكل راوتر حسب عنوان وصول الحزمة إلى الخادم. لا تستخدم 127.0.0.1 للميكروتك الخارجي. إذا كان العنوان محفوظًا مسبقًا فاختر إعادة تشغيل الخدمة من صفحة FreeRADIUS في فترة الصيانة لمزامنة التعريفات الحالية. قد تتوقف المصادقة مؤقتًا. عند فشل التحقق يستعيد المزامن الملف السابق ويظهر تحذير. لا تكرر إضافة الراوتر. راجع توافق المفاتيح والعناوين وتكرارها وأذونات المزامنة.

جرّب كرتًا من الباقة والشبكة المحددتين، وتحقق من ارتفاع عداد القبول في MikroTik وتسجيل بداية الجلسة ونهايتها. اتصال API وحده لا يثبت المصادقة. عند استخدام Called ID راجع مطابقة اسم خادم Hotspot، وتحقق من أي ترجمة لعنوان المصدر.
