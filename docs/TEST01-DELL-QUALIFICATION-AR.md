# Test 01 — خطة التأهيل على Dell

## خط الأساس المدمج
- SHA: 36f5150754eb9517558b5a9459250d07a8ac7504 (PR #1).
- CI: https://github.com/salehbinamrat/Hadramout-Radius2/actions/runs/49152413981 — 16/16 web jobs؛ الترقية Node22 وNode24 مع نقل وموافقة مختبريين فقط. لا server-approved.
- تقرير الأدلة: https://github.com/salehbinamrat/Hadramout-Radius2/actions/runs/49152413981/artifacts/16698456795 ؛ APK بعد الدمج: https://github.com/salehbinamrat/Hadramout-Radius2/actions/runs/49167594486.

## الفحص الأول — أوامر قراءة فقط على Dell
```bash
cat /etc/os-release
uname -m
free -h
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS
df -h /
ls -ld /var/www /var/www/salfanet-radius /var/www/hadramout-radius 2>/dev/null || true
for s in mariadb nginx freeradius hadramout-update.service; do printf '%s: ' "$s"; systemctl is-active "$s" || true; done
```
أرسل المخرجات دون كلمات المرور أو .env أو بيانات المشتركين. لا تثبيت ولا حذف ولا تغيير origin قبل تحديد إن كان Dell خاليًا أو يحتوي المشروع السابق. لا تثبيت النسختين على المضيف نفسه لأن مسارات الخدمات مشتركة. إذا كان عليه Radius2 بالفعل، فحص host-readiness.sh المراجع من النسخة المطابقة فقط وبصلاحية root بعد تحديد المسار. إذا كان يحتوي النظام السابق، نسخة احتياطية متحققة وخطة انتقال منفصلة؛ لا ترقية مباشرة بين المستودعين.

## القبول التالي
1. تأهيل مصدر Git الحقيقي على main للـSHA المحدد، مع إعادة اختبار العامل واللوحة دون مرآة Git؛ الموافقة المختبرية تبقى منفصلة عن النشر.
2. تحديد نظام Debian ومواصفات وبيانات Dell الفعلية؛ تأهيل تثبيت نظيف على بيئة معزولة، لا ربط إنتاجي.
3. اختبار MikroTik v6/v7 وHotspot/PPPoE، الأنماط الثلاثة، الأرصدة والمحاسبة، عدم إنشاء كروت RADIUS محليًا، النسخ والاستعادة.
4. اعتماد server-approved منفصلًا بعد تحقق جميع الشروط الفعلية، وبيان الإصدار المطابق لبصمة main. لا يوجد اعتماد أو تثبيت ميداني حتى الآن.
