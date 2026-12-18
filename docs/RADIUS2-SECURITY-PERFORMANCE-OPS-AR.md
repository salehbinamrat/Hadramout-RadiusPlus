# تقرير الأمان والأداء وسلامة البيانات + دليل التثبيت والتحديث والاستعادة

- **المشروع**: حضرموت راديوس الحديث (`Hadramout-Radius2` v1.1.0)
- **التاريخ**: 2026-12-17

---

## القسم الأول: تقرير الأمان والأداء وسلامة البيانات

### 1. الأمان والتحقق المثبت
- **عزل المصادقة والملكية**: محرك `authorize` يعمل بنظام `fail-closed`، حارس الملكية المركزية `mikrotik-voucher-guard.ts` يمنع إنشاء/نسخ كروت RADIUS إلى الراوتر في وضع RADIUS، وتوكنات `agent-jwt.ts` وملفات تعريف الارتباط `portal-cookie.ts` تعمل بنظام `fail-closed` عند تعطل قاعدة البيانات أو بيئة الإنتاج.
- **حماية رفع الصور والقوالب (OWASP File Upload)**: التحقق الصارم في `voucher-template-save.ts` و`voucher-design-file.ts` من MIME وmagic bytes لصور `PNG/JPEG/WebP` فقط وبحد أقصى `5 MB`، رفض `SVG` والروابط الخارجية، إزالة وسم `<img src="{{backgroundImage}}" />` المكسور عند عدم صلاحية الخلفية، وتوليد QR محليًا داخل الخادم مع ترويسة `Content-Security-Policy` و`Referrer-Policy: no-referrer` عند الطباعة.
- **حماية API وProxy**: تقييد حدود `page` و`limit` (حتى 500 كرت) في `/api/hotspot/voucher`، استخدام `BoundedRateLimiter` و`extractTrustedClientIp` في `backend/src/proxy.ts` لمنع تزوير `X-Forwarded-For`، والتحقق من صلاحيات `requirePermission` على جميع المسارات الحساسة.
- **استقلال مصدر التحديث**: `update-source.ts` و`hadramout-update-source.test.mjs` يرفضان أي أصل غير `salehbinamrat/Hadramout-Radius2`.

### 2. الأداء والتحسينات المطبقة
- **طباعة دفعات الكروت (حتى 500 كرت)**: تحويل توليد QR المحلي في `voucher-print.service.ts` إلى دفعات متوازية مقيدة (`QR_BATCH_SIZE = 20` عبر `Promise.all`) لتسريع التجهيز مع إبقاء استهلاك الذاكرة محدودًا وترتيب الكروت ثابتًا.
- **تخزين القوالب**: فصل `backgroundImage` (`LONGTEXT`) عن `htmlTemplate` (`TEXT`) عبر `{{backgroundImage}}`، مما يقلص حجم `htmlTemplate` من عشرات الكيلوبايت إلى ~1–3 KB ويزيل تكرار Base64 في قاعدة البيانات.
- **الواجهة الأمامية**: تثبيت مصفوفات `payments` و`users` و`paymentGateways` داخل `useMemo` لمنع إعادة حساب المشتقات في كل دورة رسم، وتنظيف 14 استيرادًا/ثابتًا ميتًا (`backend lint`: **0 أخطاء و0 تحذيرات**).

### 3. سلامة البيانات والمعاملات
- **ذرية قوالب الكروت**: كل من الحفظ/التحديث وربط الباقات (`saveVoucherTemplate`) وحذف القالب المرتبط (`DELETE /api/voucher-templates/[id]`) يتم داخل معاملة `prisma.$transaction` لمنع الحالات الجزئية.
- **صفر تغييرات مخطط غير معتمدة**: لم يُعدل `backend/prisma/schema.prisma`؛ التوافق محفوظ 100% مع الترحيلات القائمة وحارس التحديث الآمن (`safe-update`).

---

## القسم الثاني: دليل التثبيت والتحديث والتراجع والاستعادة (Debian 12)

> **تنبيه**: جميع الأوامر أدناه مأخوذة مباشرة من ملفات المشروع الفعلية (`INSTALLATION_GUIDE.md`، `UPGRADE_GUIDE.md`، `ROLLBACK_GUIDE.md`، `frontend/vps-install/safe-update/`). لا تُشغّل `prisma db push --accept-data-loss` على بيانات حية أبدًا.

### 1. البناء والتشغيل المحلي/المختبري من الأرشيف النظيف
```bash
unzip Hadramout-Radius2-Developed.zip
cd Hadramout-Radius2-Developed

# 1) تثبيت الاعتماديات بالـ lockfile المعتمد (Node >= 22 / Node 24 + pnpm 11.21.0)
pnpm install --frozen-lockfile

# 2) تجهيز عميل Prisma والتحقق من المخطط (ضع DATABASE_URL وNEXTAUTH_SECRET في .env)
pnpm --filter @salfanet/backend exec prisma validate
pnpm --filter @salfanet/backend exec prisma generate

# 3) تشغيل الاختبارات الأساسية قبل البناء
node --test \
  backend/tests/p0-hardening-suite.test.mjs \
  backend/tests/p0-behavioral-radius-and-vouchers.test.mjs \
  backend/tests/hadramout-update-source.test.mjs \
  backend/tests/radius2-independence.test.mjs \
  backend/tests/radius2-isolation-privacy.test.mjs
pnpm --filter @salfanet/backend exec tsx --test \
  tests/starlink-diagnostics.test.ts \
  tests/voucher-list-row.test.ts \
  tests/voucher-design-validation.test.ts \
  tests/radtest-response.test.ts \
  tests/session-export-policy.test.ts \
  tests/timezone.test.ts
pnpm --filter @salfanet/backend exec vitest run \
  tests/cron-timezone-hardening.test.ts \
  tests/phase7-database-hardening.test.ts \
  tests/phase8-production-hardening.test.ts \
  tests/pppoe-external-integrity.test.ts \
  tests/radius-integrity.test.ts \
  tests/security-hardening.test.ts \
  tests/invoice-reminder-claim.test.ts

# 4) فحص الأنواع والتنسيق وبناء الإنتاج
pnpm --filter @salfanet/shared-types build
pnpm --filter @salfanet/backend typecheck && pnpm --filter @salfanet/frontend typecheck
pnpm --filter @salfanet/backend lint && pnpm --filter @salfanet/frontend lint
pnpm --filter @salfanet/backend build && pnpm --filter @salfanet/frontend build
```

### 2. تطبيق الترحيلات والنسخ الاحتياطي والتحديث الآمن على Debian
- **قبل أي تحديث**: أنشئ نسخة احتياطية كاملة لقاعدة MariaDB وإعدادات `.env` وFreeRADIUS عبر سكربتات `frontend/vps-install/safe-update/` وتحقق من البصمة (`sha256sum`) وقابلية الاستعادة على قاعدة معزولة.
- **التحديث من لوحة الإدارة (`ServerUpdatePanel`)**: يتم حصريًا عبر قناة `server-approved` المرتبطة بمستودع `salehbinamrat/Hadramout-Radius2` بعد التحقق من SHA-256 والسلف وتوافق المخطط، مع التبديل الذري وإعادة فحص `/api/health` وFreeRADIUS قبل إعلان الاكتمال.
- **التراجع (Rollback)**: عند فشل فحص الصحة أو التبديل، يعيد عامل التحديث (`frontend/vps-install/safe-update/worker.sh`) تفعيل النسخة السابقة وخدمات PM2/Nginx تلقائيًا، وتُستعاد نسخة MariaDB الاحتياطية فقط عند وجود تغيير بيانات/مخطط يتعذر بقاؤه متوافقًا. راجع `ROLLBACK_GUIDE.md` و`docs/SAFE-SERVER-UPDATE.md` للتفاصيل التشغيلية الكاملة.


---

## ملحق قياس الأداء المحلي الفعلي — الأمر 06 والأمر 12 (2026-12-18)

تم تنفيذ قياس أداء محلي فعلي على وحدة طباعة الكروت بعد توحيد الخلفية (`createVoucherBackgroundRegistry` في `backend/src/lib/voucher-print-policy.ts`) على بيئة Debian 12 / Node.js `v24.24.0`:

| المؤشر المقاس | القيمة الفعلية | الملاحظة |
|---|---|---|
| عدد الكروت في الدفعة | **500 كرت** | الحد الأقصى المسموح به للطلب الواحد |
| حجم صورة الخلفية (`PNG` بصيغة Base64) | **1,398,170 بايت** (~1.33 MiB) | صورة 1200×600 صالحة الرأس |
| الحجم السابق بالتكرار الخام (500×) | **699,085,000 بايت** (~666.7 MiB) | كان يسبب تضخمًا حادًا في الذاكرة عند الطباعة |
| الحجم الفعلي بعد التوحيد (`dedupedHtmlBytes`) | **1,497,973 بايت** (~1.43 MiB) | **تقليص 466.7×** (الخلفية مدمجة **مرة واحدة فقط**) |
| الالتزام بسقف الاستجابة (`24 MiB`) | **PASS (`true`)** | أقل من 6% من السقف الأقصى |
| زمن التوليد (`renderTimeMs`) | **894.93 ms** | أقل من ثانية لـ 500 كرت |
| فرق ذاكرة الكومة (`heapDelta`) | **2,719.8 KiB** (~2.66 MiB) | استهلاك ذاكرة مستقر ومنخفض |

> **حدود القياس**: قياسات `p95` لمصادقة/محاسبة `FreeRADIUS` و`MariaDB` واستعلامات قاعدة البيانات الحية وحمل `RouterOS v6/v7` لا تزال مصنفة `BLOCKED / NOT_RUN` لغياب هذه الخدمات في بيئة التنفيذ المعزولة.
