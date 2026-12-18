import Link from 'next/link';
import type { Metadata } from 'next';
import { getCompanyInfo } from '@/lib/api/server';

export async function generateMetadata(): Promise<Metadata> {
  const company = await getCompanyInfo();
  const name = company?.name || 'حضرموت راديوس';
  return {
    title: `نظام العزل التلقائي - توثيق ${name}`,
    description: 'التوثيق الكامل لنظام العزل التلقائي لمشتركي PPPoE المنتهية اشتراكاتهم.',
  };
}

export default function IsolationDocsPage() {
  return (
    <div className="min-h-dvh bg-muted py-8 px-4">
      <div className="max-w-4xl mx-auto">

        {/* Header */}
        <div className="mb-8">
          <Link href="/admin/settings/isolation" className="text-sm text-blue-600 hover:underline mb-4 inline-block">
            ← العودة إلى إعدادات العزل
          </Link>
          <h1 className="text-3xl font-bold text-foreground mb-2">
            نظام العزل التلقائي (Isolation System)
          </h1>
          <p className="text-muted-foreground text-lg">
            التوثيق الكامل لنظام العزل التلقائي لمشتركي PPPoE عند انتهاء فترة اشتراكهم.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <span className="bg-blue-100 text-blue-800 text-xs font-medium px-2.5 py-0.5 rounded dark:bg-blue-900 dark:text-blue-200">FreeRADIUS</span>
            <span className="bg-green-100 text-green-800 text-xs font-medium px-2.5 py-0.5 rounded dark:bg-green-900 dark:text-green-200">MikroTik</span>
            <span className="bg-purple-100 text-purple-800 text-xs font-medium px-2.5 py-0.5 rounded dark:bg-purple-900 dark:text-purple-200">PPPoE</span>
            <span className="bg-orange-100 text-orange-800 text-xs font-medium px-2.5 py-0.5 rounded dark:bg-orange-900 dark:text-orange-200">Cron Job</span>
          </div>
        </div>

        {/* TOC */}
        <div className="bg-card border border-border rounded-xl p-5 mb-8">
          <h2 className="text-sm font-semibold text-muted-foreground mb-3">جدول المحتويات</h2>
          <ol className="space-y-1 text-sm text-blue-600 dark:text-blue-400">
            {[
              'نظرة عامة',
              'سير العمل الكامل',
              'مكونات النظام',
              'المهام المجدولة (Cron Job) - العزل التلقائي',
              'إعدادات MikroTik',
              'إعدادات FreeRADIUS',
              'قاعدة البيانات وحالات مشترك PPPoE',
              'صفحة العزل (واجهة المشترك)',
              'إعدادات العزل في لوحة الإدارة',
              'استكشاف الأخطاء وإصلاحها',
              'الفرق بين الحالات: isolated و blocked و stop',
            ].map((item, i) => (
              <li key={i}>
                <a href={`#section-${i + 1}`} className="hover:underline">
                  {i + 1}. {item}
                </a>
              </li>
            ))}
          </ol>
        </div>

        <div className="space-y-10 text-foreground">

          {/* Section 1 */}
          <section id="section-1">
            <SectionTitle number={1} title="نظرة عامة" />
            <Prose>
              <p>
                يعمل نظام العزل على <strong>تقييد الوصول إلى الإنترنت</strong> للمشترك المنتهي اشتراكه بدلًا من حظر تسجيل الدخول بالكامل. يظل بإمكان المشترك الاتصال عبر PPPoE، ولكن:
              </p>
              <ul>
                <li>يحصل على عنوان IP من النطاق <Code>pool-isolir</Code> (مثلًا: <Code>192.168.200.x</Code>) بدلًا من العنوان الطبيعي</li>
                <li>تُقيّد سرعة الاتصال (مثلًا: <Code>64k/64k</Code>)</li>
                <li>يُعاد توجيه جميع طلبات HTTP/HTTPS إلى صفحة <Code>/isolated</Code> (صفحة السداد والتنبيه)</li>
                <li>يُسمح فقط بالوصول إلى DNS وبوابة الدفع وخادم الفوترة</li>
              </ul>
              <p>
                بعد قيام المشترك بالسداد وتأكيد الفاتورة، تعود الحالة تلقائيًا إلى <Code>active</Code> ويُرفع العزل فورًا.
              </p>
            </Prose>
          </section>

          {/* Section 2 */}
          <section id="section-2">
            <SectionTitle number={2} title="سير العمل الكامل" />
            <CodeBlock>{`1. المهمة المجدولة CRON JOB (كل ساعة)
   └─► فحص جدول pppoe_users WHERE status='active' AND expiredAt < CURDATE()
   
2. لكل مشترك منتهي الاشتراك:
   ├─► تحديث الحالة: active → isolated
   ├─► Radcheck: الإبقاء على Cleartext-Password (يُسمح للمشترك بالدخول)
   ├─► Radcheck: حذف Auth-Type:Reject
   ├─► Radusergroup: النقل إلى مجموعة 'isolir'
   ├─► Radreply: حذف Framed-IP-Address (إزالة IP الثابت)
   ├─► MikroTik API: فصل الجلسة النشطة
   └─► الإشعار: إرسال تنبيه واتساب/بريد للمشترك

3. إعادة اتصال المشترك بـ PPPoE:
   ├─► FreeRADIUS: نجاح المصادقة
   ├─► FreeRADIUS: تعيين ملف PPP باسم 'isolir'
   ├─► MikroTik: Rate-limit 64k/64k
   └─► MikroTik: تعيين IP من pool-isolir (192.168.200.x)

4. فتح المتصفح من قبل المشترك:
   ├─► MikroTik NAT: إعادة توجيه HTTP(80) و HTTPS(443) إلى خادم الفوترة
   ├─► Next.js Middleware (proxy.ts): اكتشاف IP من نطاق العزل
   └─► إعادة التوجيه إلى /isolated?ip=192.168.200.x

5. صفحة /isolated:
   ├─► عرض معلومات الحساب (الاسم، تاريخ الانتهاء)
   ├─► عرض الفواتير غير المدفوعة + رابط السداد
   └─► عرض بيانات التواصل مع الدعم الفني

6. بعد السداد:
   ├─► حالة الفاتورة: PENDING → PAID
   ├─► حالة المشترك: isolated → active
   ├─► Radusergroup: العودة إلى المجموعة/الباقة الطبيعية
   └─► يعيد المشترك الاتصال بـ PPPoE لاستعادة الخدمة كاملة`}</CodeBlock>
          </section>

          {/* Section 3 */}
          <section id="section-3">
            <SectionTitle number={3} title="مكونات النظام" />
            <div className="overflow-x-auto">
              <table className="ao-table w-full text-sm border-collapse border border-border rounded-lg overflow-hidden">
                <thead className="bg-muted">
                  <tr>
                    {['المكوّن', 'الملف', 'الدور'].map(h => (
                      <th key={h} className="text-left px-4 py-2 font-semibold text-foreground border border-border">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {[
                    ['المهمة المجدولة', 'cron-service.js', 'تشغيل فحص العزل كل ساعة'],
                    ['منطق العزل', 'src/lib/cron/pppoe-sync.ts', 'منطق عزل مشتركي PPPoE'],
                    ['واجهة Cron', 'src/app/api/cron/route.ts', 'نقطة تنفيذ المهام المجدولة'],
                    ['واجهة الإعدادات', 'src/app/api/settings/isolation/route.ts', 'قراءة وحفظ إعدادات العزل'],
                    ['Check API', 'src/app/api/pppoe/users/check-isolation/route.ts', 'عرض حالة الاشتراك والفواتير بعد مصادقة المشترك'],
                    ['الوسيط Middleware', 'src/proxy.ts', 'اكتشاف IP العزل وإعادة التوجيه'],
                    ['إعدادات العزل', 'src/lib/isolation-settings.ts', 'تخزين مؤقت للإعدادات من قاعدة البيانات'],
                    ['صفحة العزل', 'src/app/isolated/page.tsx', 'الصفحة المعروضة للمشترك المعزول'],
                    ['إعدادات الإدارة', 'src/app/admin/settings/isolation/page.tsx', 'صفحة ضبط الإعدادات للمشرف'],
                    ['سكربتات MikroTik', 'src/app/admin/settings/isolation/mikrotik/page.tsx', 'مولد أوامر MikroTik التلقائي'],
                  ].map(([comp, file, role]) => (
                    <tr key={comp} className="bg-card hover:bg-muted">
                      <td className="px-4 py-2 font-medium border border-border">{comp}</td>
                      <td className="px-4 py-2 font-mono text-xs text-blue-700 dark:text-blue-300 border border-border">{file}</td>
                      <td className="px-4 py-2 text-muted-foreground border border-border">{role}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 4 */}
          <section id="section-4">
            <SectionTitle number={4} title="المهام المجدولة (Cron Job) - العزل التلقائي" />
            <Prose>
              <p><strong>الجدول الزمني:</strong> <Code>0 * * * *</Code> - كل ساعة بالضبط (الدقيقة 00)</p>
              <p>تعمل المهمة المجدولة عبر PM2 وتستدعي نقطة <Code>POST /api/cron</Code> بالمعامل <Code>type: "pppoe_auto_isolir"</Code>.</p>
            </Prose>
            <h3 className="font-semibold text-lg mt-4 mb-2">الخطوات المنفذة لكل مشترك منتهي الاشتراك</h3>
            <CodeBlock>{`// 1. Update status → 'isolated'
// 2. الإبقاء على Cleartext-Password في radcheck (للسماح بالدخول)
// 3. حذف Auth-Type:Reject من radcheck
// 4. حذف Reply-Message من radreply
// 5. النقل إلى مجموعة 'isolir' في radusergroup
// 6. حذف Framed-IP-Address من radreply
// 7. فصل الجلسة عبر MikroTik API (منفذ 8728/8729)
// 8. بديل احتياطي: فصل CoA إذا تعذر MikroTik API
// 9. Update radacct: set acctstoptime=NOW()
// 10. إرسال إشعار واتساب / بريد إلكتروني`}</CodeBlock>
            <h3 className="font-semibold text-lg mt-4 mb-2">التشغيل اليدوي</h3>
            <CodeBlock>{`# Via API
curl -X POST http://localhost:3000/api/cron \\
  -H "Content-Type: application/json" \\
  -d '{"type": "pppoe_auto_isolir"}'`}</CodeBlock>
            <h3 className="font-semibold text-lg mt-4 mb-2">فحص سجل المهام المجدولة</h3>
            <CodeBlock>{`pm2 logs salfanet-cron --lines 50

# مثال على سجل ناجح:
# [CRON] Running PPPoE Auto Isolir (attempt 1/3)...
# [PPPoE Auto-Isolir] Found 3 expired user(s) to isolate
# [PPPoE Auto-Isolir] User john123 isolated
# [CRON] PPPoE Auto Isolir completed: ✓ Isolated 3/3 users`}</CodeBlock>
          </section>

          {/* Section 5 */}
          <section id="section-5">
            <SectionTitle number={5} title="إعدادات MikroTik" />
            <InfoBox type="warning">
              يمكن توليد السكربت الكامل تلقائيًا من <strong>لوحة الإدارة ← الإعدادات ← العزل ← إعداد MikroTik</strong>
            </InfoBox>

            <h3 className="font-semibold text-lg mt-4 mb-2">السكربت 1: نطاق العناوين (IP Pool)</h3>
            <CodeBlock>{`/ip pool
add name=pool-isolir ranges=192.168.200.2-192.168.200.254 \\
    comment="IP Pool for isolated users"`}</CodeBlock>

            <h3 className="font-semibold text-lg mt-4 mb-2">السكربت 2: ملف PPP Profile</h3>
            <CodeBlock>{`/ppp profile
add name=isolir \\
    local-address=pool-isolir \\
    remote-address=pool-isolir \\
    rate-limit=64k/64k \\
    comment="PPP Profile for isolated users"`}</CodeBlock>
            <InfoBox type="info">
              يجب أن يكون اسم الملف <Code>isolir</Code> <strong>بالضبط</strong> لأن النظام يكتب <Code>isolir</Code> في جدول <Code>radusergroup</Code> ليعتمد عليه FreeRADIUS.
            </InfoBox>

            <h3 className="font-semibold text-lg mt-4 mb-2">السكربت 3: قواعد الجدار الناري (Firewall Filter)</h3>
            <CodeBlock>{`/ip firewall filter
# السماح بـ DNS للمشترك المعزول
add chain=forward src-address=192.168.200.0/24 \\
    protocol=udp dst-port=53 action=accept \\
    comment="Allow DNS for isolated users"

# Allow ICMP (ping)
add chain=forward src-address=192.168.200.0/24 \\
    protocol=icmp action=accept \\
    comment="Allow ping for isolated users"

# السماح بخادم الفوترة - استبدل بعنوان IP الخادم الخاص بك!
add chain=forward src-address=192.168.200.0/24 \\
    dst-address=103.x.x.x action=accept \\
    comment="Allow access to billing server"

# Allow payment gateway
add chain=forward src-address=192.168.200.0/24 \\
    dst-address-list=payment-gateways action=accept \\
    comment="Allow access to payment gateways"

# حظر بقية الوصول إلى الإنترنت
add chain=forward src-address=192.168.200.0/24 \\
    action=drop \\
    comment="Block internet for isolated users"`}</CodeBlock>

            <h3 className="font-semibold text-lg mt-4 mb-2">السكربت 4: قواعد NAT (إعادة التوجيه)</h3>
            <CodeBlock>{`/ip firewall nat
# إعادة توجيه HTTP - استبدل 103.x.x.x بعنوان IP الخادم!
add chain=dstnat src-address=192.168.200.0/24 \\
    protocol=tcp dst-port=80 \\
    dst-address=!103.x.x.x dst-address-list=!payment-gateways \\
    action=dst-nat to-addresses=103.x.x.x to-ports=80 \\
    comment="Redirect HTTP to isolation page"

add chain=dstnat src-address=192.168.200.0/24 \\
    protocol=tcp dst-port=443 \\
    dst-address=!103.x.x.x dst-address-list=!payment-gateways \\
    action=dst-nat to-addresses=103.x.x.x to-ports=443 \\
    comment="Redirect HTTPS to isolation page"`}</CodeBlock>
          </section>

          {/* Section 6 */}
          <section id="section-6">
            <SectionTitle number={6} title="إعدادات FreeRADIUS" />
            <h3 className="font-semibold text-lg mt-4 mb-2">الجداول المستخدمة</h3>
            <div className="overflow-x-auto">
              <table className="ao-table w-full text-sm border-collapse border border-border rounded-lg overflow-hidden">
                <thead className="bg-muted">
                  <tr>
                    {['الجدول', 'الخاصية (Attribute)', 'القيمة عند العزل'].map(h => (
                      <th key={h} className="text-left px-4 py-2 font-semibold border border-border">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {[
                    ['radcheck', 'Cleartext-Password', 'كلمة مرور المشترك (تبقى كما هي)'],
                    ['radcheck', 'Auth-Type', 'تُحذف (للسماح بتسجيل الدخول)'],
                    ['radusergroup', 'groupname', 'isolir'],
                    ['radgroupreply', 'Mikrotik-Rate-Limit (group isolir)', '64k/64k'],
                    ['radgroupreply', 'Framed-Pool (group isolir)', 'pool-isolir'],
                    ['radreply', 'Framed-IP-Address', 'يُحذف (لاستخدام نطاق العزل)'],
                  ].map(([tabel, attr, val]) => (
                    <tr key={attr} className="bg-card hover:bg-muted">
                      <td className="px-4 py-2 font-mono text-xs border border-border">{tabel}</td>
                      <td className="px-4 py-2 font-mono text-xs text-blue-700 dark:text-blue-300 border border-border">{attr}</td>
                      <td className="px-4 py-2 border border-border">{val}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3 className="font-semibold text-lg mt-4 mb-2">تهيئة radgroupreply لمجموعة 'isolir'</h3>
            <CodeBlock>{`INSERT INTO radgroupreply (groupname, attribute, op, value) VALUES
('isolir', 'Framed-Pool', ':=', 'pool-isolir'),
('isolir', 'Mikrotik-Rate-Limit', ':=', '64k/64k'),
('isolir', 'Session-Timeout', ':=', '3600');`}</CodeBlock>
          </section>

          {/* Section 7 */}
          <section id="section-7">
            <SectionTitle number={7} title="قاعدة البيانات وحالات مشترك PPPoE" />
            <div className="overflow-x-auto">
              <table className="ao-table w-full text-sm border-collapse border border-border rounded-lg overflow-hidden">
                <thead className="bg-muted">
                  <tr>
                    {['الحالة', 'تسجيل دخول RADIUS', 'الوصول للإنترنت', 'البيان'].map(h => (
                      <th key={h} className="text-left px-4 py-2 font-semibold border border-border">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {[
                    ['active', 'نعم', 'كامل', 'اشتراك نشط وطبيعي'],
                    ['isolated', 'نعم', 'مقيّد', 'منتهي الاشتراك، يُعاد توجيهه إلى /isolated (مجموعة isolir، نطاق pool-isolir، سرعة 64k/64k)'],
                    ['blocked', 'لا', 'لا يوجد', 'محظور يدويًا من الإدارة (Auth-Type:Reject)'],
                    ['stop', 'لا', 'لا يوجد', 'موقوف (فواتير متأخرة، Auth-Type:Reject)'],
                  ].map(([status, login, akses, ket]) => (
                    <tr key={status} className="bg-card hover:bg-muted">
                      <td className="px-4 py-2 font-mono font-bold border border-border">{status}</td>
                      <td className="px-4 py-2 border border-border">{login}</td>
                      <td className="px-4 py-2 border border-border">{akses}</td>
                      <td className="px-4 py-2 text-sm text-muted-foreground border border-border">{ket}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3 className="font-semibold text-lg mt-4 mb-2">استعلامات SQL المنفذة عند العزل</h3>
            <CodeBlock>{`-- 1. radusergroup: النقل إلى مجموعة isolir
DELETE FROM radusergroup WHERE username = 'john123';
INSERT INTO radusergroup (username, groupname, priority) 
VALUES ('john123', 'isolir', 1);

-- 2. radcheck: التحقق من كلمة المرور وحذف الحظر
-- (الإبقاء على Cleartext-Password للسماح بتسجيل الدخول)
DELETE FROM radcheck WHERE username = 'john123' AND attribute = 'Auth-Type';

-- 3. radreply: حذف IP الثابت لاستخدام النطاق
DELETE FROM radreply WHERE username = 'john123' AND attribute = 'Framed-IP-Address';`}</CodeBlock>
          </section>

          {/* Section 8 */}
          <section id="section-8">
            <SectionTitle number={8} title="صفحة العزل (واجهة المشترك)" />
            <Prose>
              <p>رابط صفحة العزل:</p>
            </Prose>
            <CodeBlock>{`https://billing.example.org/isolated?ip=192.168.200.50
# أو
https://billing.example.org/isolated`}</CodeBlock>
            <h3 className="font-semibold text-lg mt-4 mb-2">آلية إعادة التوجيه</h3>
            <CodeBlock>{`1. يعترض MikroTik NAT طلبات HTTP/HTTPS القادمة من نطاق العزل
2. يُحوّل الطلب إلى خادم الفوترة (103.x.x.x:80/443)
3. يكتشف Next.js Middleware (proxy.ts) أن عنوان المصدر ضمن نطاق العزل
4. يُعيد الوسيط التوجيه إلى /isolated?ip=192.168.200.x
5. تسجيل دخول المشترك، ثم عرض فواتيره وحالة اشتراكه.`}</CodeBlock>
            <InfoBox type="info">
              تتطلب واجهة <Code>/api/pppoe/users/check-isolation</Code> جلسة مشترك موثقة؛ لا يكفي اسم المستخدم أو عنوان IP لعرض الفواتير.
            </InfoBox>
          </section>

          {/* Section 9 */}
          <section id="section-9">
            <SectionTitle number={9} title="إعدادات العزل في لوحة الإدارة" />
            <Prose><p>المسار: <strong>لوحة الإدارة ← الإعدادات ← العزل</strong></p></Prose>
            <div className="overflow-x-auto mt-3">
              <table className="ao-table w-full text-sm border-collapse border border-border rounded-lg overflow-hidden">
                <thead className="bg-muted">
                  <tr>
                    {['الإعداد', 'القيمة الافتراضية', 'البيان'].map(h => (
                      <th key={h} className="text-left px-4 py-2 font-semibold border border-border">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {[
                    ['isolationEnabled', 'true', 'تفعيل أو تعطيل العزل التلقائي'],
                    ['isolationIpPool', '192.168.200.0/24', 'نطاق CIDR لعناوين IP للمشتركين المعزولين'],
                    ['isolationRateLimit', '64k/64k', 'حد السرعة بصيغة MikroTik'],
                    ['isolationRedirectUrl', '{baseUrl}/isolated', 'رابط إعادة التوجيه لصفحة العزل'],
                    ['isolationMessage', '(النص الافتراضي)', 'الرسالة المعروضة للمشترك'],
                    ['isolationAllowDns', 'true', 'السماح باستعلامات DNS للمشترك المعزول'],
                    ['isolationAllowPayment', 'true', 'السماح بالوصول لبوابة الدفع أثناء العزل'],
                    ['isolationNotifyWhatsapp', 'true', 'إرسال إشعار واتساب عند العزل'],
                    ['isolationNotifyEmail', 'false', 'إرسال إشعار بريد إلكتروني عند العزل'],
                    ['gracePeriodDays', '0', 'أيام السماح بعد انتهاء الاشتراك قبل تنفيذ العزل'],
                  ].map(([setting, def, ket]) => (
                    <tr key={setting} className="bg-card hover:bg-muted">
                      <td className="px-4 py-2 font-mono text-xs text-blue-700 dark:text-blue-300 border border-border">{setting}</td>
                      <td className="px-4 py-2 font-mono text-xs border border-border">{def}</td>
                      <td className="px-4 py-2 text-muted-foreground border border-border">{ket}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 10 */}
          <section id="section-10">
            <SectionTitle number={10} title="استكشاف الأخطاء وإصلاحها" />

            <TroubleshootBlock title="المشترك المنتهي اشتراكه لم يُعزل">
              <CodeBlock>{`# 1. التحقق من عمل المهمة المجدولة
pm2 logs salfanet-cron --lines 100 | grep "Auto معزول"

# 2. التشغيل اليدوي
curl -X POST http://localhost:3000/api/cron \\
  -H "Content-Type: application/json" \\
  -d '{"type": "pppoe_auto_isolir"}'

# 3. فحص قاعدة البيانات
SELECT username, status, expiredAt 
FROM pppoe_users 
WHERE status = 'active' AND expiredAt < CURDATE();`}</CodeBlock>
            </TroubleshootBlock>

            <TroubleshootBlock title="المشترك المعزول لا يزال يصل إلى الإنترنت">
              <CodeBlock>{`# في MikroTik - تحقق هل حصل المشترك على IP من pool-isolir
/ppp active print where name=USERNAME

# فحص radusergroup
SELECT * FROM radusergroup WHERE username = 'USERNAME';
-- يجب أن تكون: groupname = 'isolir'

# تأكد من إعادة اتصال المشترك بعد العزل!`}</CodeBlock>
            </TroubleshootBlock>

            <TroubleshootBlock title="صفحة /isolated لا تظهر">
              <CodeBlock>{`# فحص قواعد NAT في MikroTik
/ip firewall nat print

# تحقق من حصول المشترك على IP من pool-isolir
/ip pool used print where pool=pool-isolir

# فحص سجل الوسيط (Middleware)
pm2 logs salfanet-radius --lines 20 | grep PROXY`}</CodeBlock>
            </TroubleshootBlock>

            <TroubleshootBlock title="بيانات المشترك لا تظهر في صفحة /isolated">
              <CodeBlock>{`# اختبار نقطة الواجهة مباشرة
curl -i "https://billing.example.org/api/pppoe/users/check-isolation" # 401 بدون جلسة موثقة

# تأكد من إعادة اتصال المشترك بـ PPPoE بعد العزل
# (قد لا يكون عنوان IP القديم قد تَحدّث بعد في radacct)`}</CodeBlock>
            </TroubleshootBlock>

            <TroubleshootBlock title="بعد السداد، لا يزال المشترك معزولًا">
              <CodeBlock>{`# فحص الحالة في قاعدة البيانات
SELECT status FROM pppoe_users WHERE username = 'USERNAME';
SELECT groupname FROM radusergroup WHERE username = 'USERNAME';
SELECT attribute, value FROM radreply WHERE username = 'USERNAME';

# يجب فصل وإعادة اتصال PPPoE للمشترك بعد السداد!`}</CodeBlock>
            </TroubleshootBlock>
          </section>

          {/* Section 11 */}
          <section id="section-11">
            <SectionTitle number={11} title="الفرق بين الحالات: isolated و blocked و stop" />
            <InfoBox type="info">
              <strong>لماذا لا تستخدم حالة isolated الخاصية Auth-Type:Reject؟</strong>
              <br /><br />
              على عكس <Code>blocked</Code>/<Code>stop</Code>، يظل بإمكان المشترك في حالة <Code>isolated</Code> <strong>تسجيل الدخول</strong> عبر PPPoE للأسباب التالية:
              <ul className="list-disc list-inside mt-2 space-y-1">
                <li>يحتاج للاتصال حتى يتمكن من رؤية صفحة السداد</li>
                <li>بدون اتصال لن يعرف كيف أو أين يدفع الفاتورة</li>
                <li>يقيّد النظام الوصول عبر MikroTik (نطاق IP + الجدار الناري) بدلًا من رفض مصادقة RADIUS</li>
              </ul>
            </InfoBox>
            <CodeBlock>{`ملخص المسار:
expiredAt < اليوم
└──► (فحص Cron كل ساعة)
     └──► status = isolated
          └──► radusergroup = 'isolir'
               └──► (إعادة اتصال المشترك)
                    └──► IP: 192.168.200.x
                         └──► (Browser)
                              └──► MikroTik NAT redirect → /isolated
                                   └──► سداد المشترك للفاتورة
                                        └──► status = active
                                             └──► (Reconnect PPPoE)
                                                  └──► إنترنت كامل`}</CodeBlock>
          </section>

        </div>

        {/* Footer */}
        <div className="mt-12 pt-6 border-t border-border text-center text-sm text-muted-foreground">
          <p>حضرموت راديوس (Hadramout RADIUS) - توثيق نظام العزل التلقائي</p>
          <Link href="/admin/settings/isolation" className="text-blue-600 hover:underline mt-1 inline-block">
            ← العودة إلى إعدادات العزل
          </Link>
        </div>

      </div>
    </div>
  );
}

// ─── Component helpers ───────────────────────────────────────────────────

function SectionTitle({ number, title }: { number: number; title: string }) {
  return (
    <div className="flex items-center gap-3 mb-3">
      <span className="w-8 h-8 rounded-full bg-blue-600 text-white text-sm font-bold flex items-center justify-center flex-shrink-0">
        {number}
      </span>
      <h2 className="text-xl font-bold text-foreground">{title}</h2>
    </div>
  );
}

function Prose({ children }: { children: React.ReactNode }) {
  return (
    <div className="prose prose-sm prose-gray dark:prose-invert max-w-none space-y-2 text-foreground [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1">
      {children}
    </div>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="bg-muted text-blue-700 dark:text-blue-300 px-1.5 py-0.5 rounded text-xs font-mono">
      {children}
    </code>
  );
}

function CodeBlock({ children }: { children: React.ReactNode }) {
  return (
    <pre className="bg-gray-900 text-gray-100 rounded-lg p-4 overflow-x-auto text-xs font-mono leading-relaxed mt-2 mb-4 whitespace-pre-wrap">
      {children}
    </pre>
  );
}

function InfoBox({ type, children }: { type: 'info' | 'warning'; children: React.ReactNode }) {
  const styles = {
    info: 'bg-blue-50 border-blue-200 text-blue-900 dark:bg-blue-900/20 dark:border-blue-700 dark:text-blue-200',
    warning: 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-900/20 dark:border-amber-700 dark:text-amber-200',
  };
  return (
    <div className={`border rounded-lg p-4 my-3 text-sm ${styles[type]}`}>
      {children}
    </div>
  );
}

function TroubleshootBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      <h3 className="font-semibold text-base text-foreground mb-2 flex items-center gap-2">
        <span className="text-red-500">●</span> {title}
      </h3>
      {children}
    </div>
  );
}
