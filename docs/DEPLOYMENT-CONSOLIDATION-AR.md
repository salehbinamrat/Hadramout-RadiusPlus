# دليل توحيد مسار النشر وإدارة الدمج عبر GitHub — حضرموت راديوس

## 1. المسار الرسمي الموحّد للنشر والتحديث
لتفادي التشتت بين المجلدات الموروثة (`deploy/` و`frontend/production/` و`frontend/vps-install/`):
- **المسار الرسمي المعتمد لـ Debian 12 / 13:** `frontend/vps-install/` (يشمل `vps-installer-debian.sh` ونظام التحديث الآمن `frontend/vps-install/safe-update/`).
- **مجلد `deploy/`:** يُستخدم كمرجع لقوالب Nginx وFreeRADIUS (`deploy/nginx/` و`deploy/freeradius/`).
- **مجلد `frontend/production/`:** موروث للتوافق الرجعي فقط؛ يُنصح بعدم إضافة أي سكربتات جديدة داخله والاكتفاء بتحديث `frontend/vps-install/`.

## 2. خطوات رفع الحزمة إلى GitHub والتحقق من بوابات CI
1. أنشئ فرعاً جديداً من أحدث `main`:
   ```bash
   git checkout main && git pull origin main
   git checkout -b hardening/hadramout-v5.52.2
   ```
2. طبّق ملفات الحزمة وتحقق محلياً من الفروقات (`git status` و`git diff --stat`) وتأكد من عدم وجود أي أسرار أو ملفات `.env`.
3. شغّل الاختبارات السريعة قبل الدفع:
   ```bash
   node --test backend/tests/p0-hardening-suite.test.mjs backend/tests/p1-hardening-suite.test.mjs backend/tests/p2-hardening-suite.test.mjs mobile/scripts/server-config.test.mjs
   ```
4. ادفع الفرع وافتح Pull Request إلى `main`، وتأكد من نجاح جميع بوابات `.github/workflows/check-web.yml` و`.github/workflows/build-apk.yml` على رأس الالتزام الحالي قبل الدمج أو إصدار نسخة `server-approved`.
