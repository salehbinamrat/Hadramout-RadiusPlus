# الدليل الفني والتشغيلي الشامل — حضرموت راديوس (Hadramout RADIUS v1.1.0)

يغطي هذا الدليل الإعداد والتشغيل الفعلي لنظام **حضرموت راديوس — Hadramout RADIUS** على خوادم **Debian** مع **FreeRADIUS** و**MariaDB** وراوترات **MikroTik RouterOS v6 وv7**، بما يطابق الوظائف المطبقة فعليًا في الكود.

## 1. التثبيت على Debian (12 / 13)
1. ثبت الحزم الأساسية: Node.js 20+، `pnpm`، MariaDB Server، FreeRADIUS (`freeradius freeradius-mysql freeradius-rest freeradius-utils`)، Nginx، وPM2.
2. أنشئ قاعدة البيانات واستورد الترحيلات غير المدمرة بما فيها ترحيل `backend/prisma/migrations/20261213_p0_central_radius_and_templates/migration.sql`.
3. انسخ `backend/.env.example` إلى `backend/.env` و`frontend/.env.example` إلى `frontend/.env` واضبط:
   - `DATABASE_URL`، `NEXTAUTH_SECRET`، `AGENT_JWT_SECRET`
   - `ALLOWED_ORIGINS` (نطاقات صريحة دون `*` مع credentials)
   - `TRUSTED_PROXIES` (عنوان خادم Nginx/الوكيل العكسي)
   - `RADIUS_COA_PORT=3799` و`RADIUS_COA_SECRET`
4. نفذ: `pnpm install --frozen-lockfile && pnpm --filter @salfanet/backend prisma generate && pnpm build`.

## 2. إعداد FreeRADIUS (سياسة Fail-Closed)
- انسخ ملفات الإعداد من `backend/freeradius-config/` إلى `/etc/freeradius/3.0/`:
  - `mods-available/rest` و`mods-enabled/rest` (الاتصال بـ `http://localhost:3001/api/radius/{authorize,post-auth,accounting}`)
  - `sites-available/default` و`sites-enabled/default`
- يعتمد مسار `authorize` سياسة **Fail-Closed**:
  ```
  rest {
      fail = reject
      invalid = reject
  }
  ```
  بحيث لا يتجاوز FreeRADIUS التحقق من الرصيد أو الصلاحية أو التعطيل عبر الرجوع إلى SQL في حال تعطل الخادم.
- أعد تشغيل الخدمة: `systemctl restart freeradius && freeradius -CX`.

## 3. ربط MikroTik RouterOS v6
```routeros
/radius add service=hotspot,ppp address=<DEBIAN_SERVER_IP> secret=<RADIUS_SECRET> timeout=3000ms
/radius incoming set accept=yes port=3799
/ip hotspot profile set [find default=yes] use-radius=yes radius-accounting=yes radius-interim-update=00:05:00
/ppp aaa set use-radius=yes accounting=yes interim-update=00:05:00
```

## 4. ربط MikroTik RouterOS v7
```routeros
/radius add service=hotspot,ppp address=<DEBIAN_SERVER_IP> secret=<RADIUS_SECRET> timeout=3s
/radius incoming set accept=yes port=3799
/ip hotspot profile set [find default=yes] use-radius=yes radius-accounting=yes radius-interim-update=5m
/ppp aaa set use-radius=yes accounting=yes interim-update=5m
```
**تنبيه معماري إلزامي:** يعمل MikroTik بوصفه **NAS** فقط في وضع RADIUS. يمنع النظام برمجيًا إنشاء أو نسخ أي كرت أو حساب RADIUS إلى `/ip/hotspot/user` أو `/ppp/secret` أو User Manager.

## 5. إعداد Hotspot وPPPoE وأنواع الكروت الثلاثة
يدعم النظام ثلاثة أنماط لتسجيل الدخول:
1. **اسم مستخدم فقط (`username_only`)**: يرسل المحرك `Auth-Type := Accept` بعد التحقق من جميع قيود الرصيد والصلاحية والراوتر دون مطالبة المشترك بكلمة مرور.
2. **اسم مستخدم وكلمة مرور متطابقان (`same`)**: يتحقق FreeRADIUS من `Cleartext-Password` المطابقة للرمز.
3. **اسم مستخدم وكلمة مرور مختلفان (`different`)**: يحافظ النظام على كلمة المرور المستقلة ويرفض أي كلمة مرور خاطئة.

## 6. المحاسبة والأرصدة الكبيرة 64-bit والأرشفة التراكمية
- يستخدم محرك `radius-quota.ts` حسابات `BigInt` بدقة 64-bit لدعم أحجام من `100 MB` حتى `1 TB+` عبر `Mikrotik-Total-Limit` و`Mikrotik-Total-Limit-Gigawords`.
- معيار الوحدات الثنائية (IEC): `1 GiB = 1,073,741,824 bytes`، و`1 Gigaword = 4 GiB = 4,294,967,296 bytes`.
- قبل حذف أي سجلات مغلقة من `radacct` أقدم من 90 يومًا، يقوم `radacct-retention.ts` بترحيل الاستهلاك ذريًا داخل معاملة قاعدة بيانات إلى جدول `radacct_usage_archive` حتى لا يزيد الرصيد المتبقي لأي كرت.

## 7. إعداد CoA وDisconnect-Request
- تأكد من تفعيل `/radius incoming set accept=yes port=3799` على MikroTik وفتح منفذ UDP 3799 من خادم Debian فقط.
- ينفذ `coa.service.ts` أداة `radclient` مباشرة عبر `execFile` (دون Shell) مع إعادة محاولة محدودة (مرتان) ويسجل النتيجة الفعلية (`Disconnect-ACK` / `Disconnect-NAK` / `No reply`).

## 8. إعداد VPN وتشخيص الاتصال
- يمكن ربط الراوترات البعيدة عبر WireGuard / L2TP / SSTP / OpenVPN مع فصل تام بين:
  1. اتصال الإدارة عبر MikroTik API.
  2. اتصال المصادقة RADIUS (UDP 1812).
  3. اتصال المحاسبة Accounting (UDP 1813).
  4. اتصال الفصل CoA/Disconnect (UDP 3799).
- استخدم `GET /api/radius/connection-status` لفحص كل مستوى اتصال باستقلالية. انقطاع MikroTik API لا يعطل مصادقة RADIUS.

## 9. التحديث الآمن من لوحة الإدارة والنسخ الاحتياطي والتراجع
- راجع `docs/SAFE-SERVER-UPDATE.md` لتثبيت مشرف التحديث `/usr/local/sbin/hadramout-update-request`.
- يتطلب كل تحديث التزامًا كاملاً (`40-char SHA`) وبصمة حزمة `SHA-256` معتمدة (`server-approved`).
- ينشئ المشرف نسخة احتياطية لقاعدة البيانات ويتحقق من قابليتها للاستعادة قبل البناء المعزول، ويدعم التراجع الآمن عند الفشل دون حذف المعاملات أو سجلات الاستهلاك الجديدة.

## 10. حل مشكلات تسجيل الدخول
- تحقق من سجل `radpostauth` للرسالة العربية الصادرة من `authorize`.
- تحقق من أن `freeradius -X` يتصل بـ `http://localhost:3001/api/radius/authorize`.
- تأكد من تطابق `secret` بين جدول `nas` في قاعدة البيانات وإعدادات `/radius` في MikroTik.

## 11. بناء تطبيقات الهاتف (Flutter)
تضم الحزمة 5 تطبيقات في مجلد `mobile/`:
`admin_app`، `customer_app`، `agent_app`، `collector_app`، `technician_app`.
للبناء التجريبي:
```bash
cd mobile/<app_name>
flutter pub get && flutter analyze && flutter test
flutter build apk --release
```
لا تضع مفاتيح التوقيع الإنتاجية (`.jks` / `key.properties`) داخل المستودع.

## 12. إدارة الصلاحيات
تُتحقق جميع واجهات الإدارة عبر `requirePermission(...)` على مستوى الخادم، وواجهة التحديث محصورة بحساب `SUPER_ADMIN` النشط فقط مع فحص حي لقاعدة البيانات في كل طلب.
