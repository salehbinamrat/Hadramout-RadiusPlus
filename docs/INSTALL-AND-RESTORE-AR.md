# دليل التثبيت والنسخ الاحتياطي والتحديث الآمن والاستعادة — حضرموت راديوس (Debian 12 / 13)

## 1. المتطلبات الأساسية
- نظام التشغيل: **Debian 12 (Bookworm)** أو **Debian 13 (Trixie)** (أو Ubuntu 22.04/24.04 LTS).
- الموارد الدنيا الموصى بها: 2 vCPU، ذاكرة 2 GB RAM (يُفضل 4 GB لشبكات >500 متصل)، ومساحة تخزين حرة لا تقل عن 10 GB.
- البيئة البرمجية: Node.js 22+، `pnpm` 11+، MariaDB 10.11/11.x، FreeRADIUS 3.x، Nginx، وPM2.

## 2. التثبيت الآمن غير المدمر
1. استخرج الحزمة المضغوطة وتحقق من بصمة `SHA-256` قبل التشغيل.
2. اضبط متغيرات البيئة الإلزامية قبل التثبيت في `backend/.env` و`frontend/.env`:
   - `DATABASE_URL` بكلمة مرور قوية (يُمنع الإبقاء على كلمة المرور الافتراضية).
   - `NEXTAUTH_SECRET` و`AGENT_JWT_SECRET` و`CRON_SECRET` بمفاتيح عشوائية لا تقل عن 32 بايت (`openssl rand -hex 32`).
   - `ALLOWED_ORIGINS="https://your-domain.example"` (نطاق صريح بدون `*`).
   - `TRUSTED_PROXIES="127.0.0.1,::1"`.
   - `TZ="Asia/Aden"`.
   - `RADACCT_RETENTION_DAYS="90"` (اختياري لأرشفة سجلات `radacct` المغلقة).
3. طبّق فهارس الأداء التراكمية غير المدمرة على MariaDB:
   ```bash
   mysql -u root -p salfanet_radius < backend/prisma/migrations/20261213_hadramout_p0_indexes.sql
   ```
4. فعّل إعدادات FreeRADIUS المحدثة (`mods-available/rest` مع `Gigawords` و`mods-available/sql` مع `pool.max = 32`)، وتأكد من وجود `proxy_set_header X-Real-IP $remote_addr;` و`proxy_set_header X-Forwarded-For $remote_addr;` في Nginx.

## 3. التحقق الميداني المعزول قبل الإنتاج
شغّل سكريبت المختبر المعزول على خادم الاختبار (دون ربط أي راوتر إنتاجي):
```bash
bash frontend/vps-install/safe-update/verify-radius-p0-lab.sh
```

## 4. النسخ الاحتياطي والاستعادة والتحديث من لوحة التحكم
- **النسخ الاحتياطي قبل أي تحديث:**
  ```bash
  mysqldump --single-transaction --routines --triggers salfanet_radius | gzip > /var/backups/hadramout-db-$(date +%F-%H%M).sql.gz
  ```
- **الاستعادة الفورية عند الحاجة:**
  ```bash
  gunzip -c /var/backups/hadramout-db-YYYY-MM-DD-HHMM.sql.gz | mysql salfanet_radius
  ```
- **التحديث الآمن من لوحة التحكم:** تعتمد لوحة التحديث مسار `frontend/vps-install/safe-update/worker.sh` الذي ينشئ نسخة احتياطية كاملة، يتحقق من `SHA-256`، يطبّق التحديث، يفحص صحة `/api/health` عبر Nginx بصيغة fail-closed، ويتراجع تلقائياً في حال فشل أي مرحلة دون حذف بيانات المشتركين أو الكروت أو الفواتير.
