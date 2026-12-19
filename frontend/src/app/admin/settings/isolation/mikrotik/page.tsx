'use client';

import { useState, useEffect } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Copy, Download, CheckCircle, AlertCircle, Code, BookOpen, Server, Wifi, Shield, Loader2 } from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { formatWIB } from '@/lib/timezone';
import { useApiQuery } from '@/lib/api/hooks';

interface IsolationSettings {
  isolationIpPool: string;
  isolationServerIp: string;
  isolationRateLimit: string;
  baseUrl: string;
}

export default function MikroTikSetupPage() {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const { data: queryData, isLoading: loading } = useApiQuery<{ success: boolean; data: IsolationSettings }>('/api/settings/isolation', { staleTime: 300000 });
  const [settings, setSettings] = useState<IsolationSettings>({
    isolationIpPool: '192.168.200.0/24',
    isolationServerIp: '',
    isolationRateLimit: '64k/64k',
    baseUrl: '',
  });
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (queryData?.success) {
      setSettings({
        isolationIpPool: queryData.data.isolationIpPool || '192.168.200.0/24',
        isolationServerIp: queryData.data.isolationServerIp || '',
        isolationRateLimit: queryData.data.isolationRateLimit || '64k/64k',
        baseUrl: queryData.data.baseUrl || '',
      });
    }
  }, [queryData]);

  const copyToClipboard = async (text: string, label: string) => {
    const fallbackCopy = (str: string): boolean => {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = str;
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(textarea);
        return ok;
      } catch {
        return false;
      }
    };

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ok = fallbackCopy(text);
        if (!ok) throw new Error('copy failed');
      }
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
      addToast({ type: 'success', title: 'تم النسخ بنجاح!', description: 'تم نسخ السكربت إلى الحافظة بنجاح' });
    } catch {
      addToast({ type: 'error', title: 'فشل النسخ!', description: 'تعذر النسخ إلى الحافظة. جرّب تحديد النص والضغط على Ctrl+C.' });
    }
  };

  const downloadScript = (script: string, filename: string) => {
    const blob = new Blob([script], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Extract IP range from CIDR
  const getIpRange = (cidr: string) => {
    const [network] = cidr.split('/');
    const parts = network.split('.');
    parts[3] = '100';
    const start = parts.join('.');
    parts[3] = '200';
    const end = parts.join('.');
    return `${start}-${end}`;
  };

  // Gateway IP = first usable IP of the subnet (e.g. 192.168.200.1)
  const getGatewayIp = (cidr: string) => {
    const [network] = cidr.split('/');
    const parts = network.split('.');
    parts[3] = '1';
    return parts.join('.');
  };

  const _getNetworkAddress = (cidr: string) => {
    return cidr.split('/')[0].replace(/\.\d+$/, '.0/24');
  };

  // Script 1: IP Pool
  const ipPoolScript = `/ip pool
add name=pool-isolir ranges=${getIpRange(settings.isolationIpPool)} comment="IP Pool for isolated users"`;

  // Script 2: PPP Profile
  // local-address = gateway IP (router side of PPP link), MUST be an IP not a pool name
  // remote-address = pool name for client IP assignment
  const pppProfileScript = `/ppp profile
add name=isolir \\
    local-address=${getGatewayIp(settings.isolationIpPool)} \\
    remote-address=pool-isolir \\
    rate-limit=${settings.isolationRateLimit} \\
    use-mpls=no use-compression=no use-encryption=no \\
    comment="Profile for isolated users"`;

  // Script 2b: RADIUS Attributes - address-list agar IP langsung masuk ke isolir list
  // Ini penting! Tanpa ini, user yang belum reconnect bisa masih akses internet penuh.
  const _addressListScript = `/ip firewall address-list
# ملاحظة: تُمْلأ قائمة address-list 'isolir' تلقائيًا عبر RADIUS باستخدام Mikrotik-Address-List
# عند إعادة تسجيل دخول المشترك بملف العزل.
# للمشتركين المتصلين حاليًا أثناء العزل، يضيف النظام عنوان IP مباشرة عبر API.
# هذا السكربت للتحقق فقط ولا يحتاج لتشغيل يدوي.

# عرض محتوى قائمة العزل الحالية:
/ip firewall address-list print where list=isolir

# الحذف اليدوي (عند الحاجة):
# /ip firewall address-list remove [find list=isolir]`;

  // Script 3: Firewall Filter (Allow DNS & Payment)
  // Get server IP: use stored isolationServerIp first, fall back to extracting from baseUrl
  const getServerIp = () => {
    if (settings.isolationServerIp) return settings.isolationServerIp;
    if (!settings.baseUrl) return 'YOUR_SERVER_IP';
    try {
      const url = new URL(settings.baseUrl);
      return url.hostname;
    } catch {
      return 'YOUR_SERVER_IP';
    }
  };

  const firewallFilterScript = `/ip firewall filter
# مهم: أضف القواعد التالية قبل قاعدة DROP الموجودة مسبقًا!
# استخدم: /ip firewall filter move [rule-id] destination=[index-before-drop]
#
# الاستراتيجية: استخدام src-address-list=isolir (أدق من الشبكة الفرعية)
# يضيف RADIUS عنوان IP المشترك تلقائيًا إلى قائمة 'isolir' عبر خاصية Mikrotik-Address-List.
# يضيف النظام العنوان أيضًا عبر API فور العزل دون انتظار إعادة الاتصال.

# [1] السماح بالاتصالات القائمة (ESTABLISHED & RELATED) لردود بوابة الدفع
add chain=forward \\
    src-address-list=isolir \\
    connection-state=established,related \\
    action=accept \\
    comment="Allow established/related for isolated users"

add chain=forward \\
    dst-address-list=isolir \\
    connection-state=established,related \\
    action=accept \\
    comment="Allow return traffic to isolated users"

# [2] السماح باستعلامات DNS للمشترك المعزول
add chain=forward \\
    src-address-list=isolir \\
    protocol=udp dst-port=53 \\
    action=accept \\
    comment="Allow DNS for isolated users"

# [3] Allow ICMP (ping)
add chain=forward \\
    src-address-list=isolir \\
    protocol=icmp \\
    action=accept \\
    comment="Allow ping for isolated users"

# [4] السماح بالوصول إلى خادم الفوترة (صفحة العزل والسداد)
# مهم: استبدل ${getServerIp()} بعنوان IP خادمك الفعلي!
# جدار MikroTik لا يدعم أسماء النطاقات، بل عناوين IP فقط!
add chain=forward \\
    src-address-list=isolir \\
    dst-address=${getServerIp()} \\
    action=accept \\
    comment="Allow access to billing server - REPLACE WITH SERVER IP!"

# [5] السماح بالوصول إلى بوابة الدفع
add chain=forward \\
    src-address-list=isolir \\
    dst-address-list=payment-gateways \\
    action=accept \\
    comment="Allow access to payment gateways"

# [6] حظر بقية الوصول إلى الإنترنت
add chain=forward \\
    src-address-list=isolir \\
    action=drop \\
    comment="Block internet for isolated users"`;

  const paymentGatewayScript = `/ip firewall address-list
# ============================================
# PAYMENT GATEWAY ADDRESS LIST
# يحل RouterOS النطاق إلى IP تلقائيًا عند الإضافة
# أعد التشغيل في حال تغيّر عنوان IP
# ============================================

# Midtrans / Snap
add list=payment-gateways address=api.midtrans.com comment="Midtrans API"
add list=payment-gateways address=app.midtrans.com comment="Midtrans Snap"
add list=payment-gateways address=app.sandbox.midtrans.com comment="Midtrans Sandbox"
add list=payment-gateways address=payment.midtrans.com comment="Midtrans Payment"
add list=payment-gateways address=assets.midtrans.com comment="Midtrans Assets (JS/CSS)"

# Xendit
add list=payment-gateways address=api.xendit.co comment="Xendit API"
add list=payment-gateways address=checkout.xendit.co comment="Xendit Checkout"
add list=payment-gateways address=dashboard.xendit.co comment="Xendit Dashboard"
add list=payment-gateways address=pay.xendit.co comment="Xendit Pay"

# Duitku
add list=payment-gateways address=passport.duitku.com comment="Duitku API"
add list=payment-gateways address=merchant.duitku.com comment="Duitku Merchant"
add list=payment-gateways address=sandbox.duitku.com comment="Duitku Sandbox"

# Nicepay
add list=payment-gateways address=www.nicepay.co.id comment="Nicepay"
add list=payment-gateways address=dev.nicepay.co.id comment="Nicepay Dev"

# OY!
add list=payment-gateways address=api.oyindonesia.com comment="OY! API"
add list=payment-gateways address=pay.oyindonesia.com comment="OY! Pay"

# Flip
add list=payment-gateways address=api.flip.id comment="Flip API"
add list=payment-gateways address=flip.id comment="Flip"

# Tripay
add list=payment-gateways address=tripay.co.id comment="Tripay"
add list=payment-gateways address=payment.tripay.co.id comment="Tripay Payment"

# iPaymu
add list=payment-gateways address=my.ipaymu.com comment="iPaymu"
add list=payment-gateways address=payment.ipaymu.com comment="iPaymu Payment"

# GoPay / Gojek (QRIS & VA)
add list=payment-gateways address=api.gojek.com comment="Gojek API"
add list=payment-gateways address=gopay.co.id comment="GoPay"
add list=payment-gateways address=payment.gojek.com comment="Gojek Payment"

# DANA
add list=payment-gateways address=api.dana.id comment="DANA API"
add list=payment-gateways address=m.dana.id comment="DANA Mobile"
add list=payment-gateways address=checkout.dana.id comment="DANA Checkout"

# OVO
add list=payment-gateways address=api.ovo.id comment="OVO API"
add list=payment-gateways address=checkout.ovo.id comment="OVO Checkout"

# ShopeePay / SeaMoney
add list=payment-gateways address=open-api.airpay.co.id comment="ShopeePay API"
add list=payment-gateways address=open-api.pay.shopee.co.id comment="ShopeePay"

# Bank BCA Virtual Account
add list=payment-gateways address=p2p.klikbca.com comment="BCA KlikBCA"

# Bank BRI
add list=payment-gateways address=partner.bri.co.id comment="BRI Partner API"

# QRIS Central (GPN)
add list=payment-gateways address=qris.id comment="QRIS"
add list=payment-gateways address=api.qris.id comment="QRIS API"

# ملاحظة: أعد تشغيل السكربت كل 7 أيام لتحديث العناوين
# أو استخدم RouterOS Scheduler للتحديث التلقائي`;

  // Script 5: Firewall NAT (Redirect to Landing Page)
  const firewallNatScript = `/ip firewall nat
# إعادة توجيه HTTP إلى صفحة العزل
# مهم: استبدل ${getServerIp()} بعنوان IP خادمك الفعلي!
# استخدام src-address-list=isolir لمزيد من الدقة
add chain=dstnat \\
    src-address-list=isolir \\
    protocol=tcp dst-port=80 \\
    dst-address=!${getServerIp()} \\
    dst-address-list=!payment-gateways \\
    action=dst-nat \\
    to-addresses=${getServerIp()} \\
    to-ports=80 \\
    comment="Redirect HTTP to isolation page"

# إعادة توجيه HTTPS إلى صفحة العزل
add chain=dstnat \\
    src-address-list=isolir \\
    protocol=tcp dst-port=443 \\
    dst-address=!${getServerIp()} \\
    dst-address-list=!payment-gateways \\
    action=dst-nat \\
    to-addresses=${getServerIp()} \\
    to-ports=443 \\
    comment="Redirect HTTPS to isolation page"`;

  // Script 6: Address List (Alternative approach) - REMOVED, use payment gateway list instead

  // Complete Script
  const completeScript = `# ============================================
# MIKROTIK ISOLATION SYSTEM SETUP
# Auto-generated script
# Generated: ${formatWIB(new Date())}
# ============================================
# 
# IMPORTANT NOTES:
# 1. استبدل ${getServerIp()} بعنوان IP خادمك!
#    مثال: 103.xxx.xxx.xxx (عنوان IP العام للخادم)
# 2. جدار MikroTik لا يدعم أسماء النطاقات، بل IP فقط!
# 3. تُحل نطاقات بوابة الدفع تلقائيًا إلى عناوين IP
# 4. يعتمد الجدار الناري على src-address-list=isolir
#    يملأ RADIUS هذه القائمة تلقائيًا عبر Mikrotik-Address-List
# 
# ============================================

${ipPoolScript}

${pppProfileScript}

${paymentGatewayScript}

${firewallFilterScript}

${firewallNatScript}

# ============================================
# اكتمل الإعداد
# ============================================
# 
# بعد تشغيل هذا السكربت:
# 1. يُضاف المشترك المعزول إلى قائمة 'isolir' تلقائيًا عبر RADIUS
# 2. يضيف النظام IP عبر API فور العزل دون انتظار إعادة الاتصال
# 3. حدّ السرعة ${settings.isolationRateLimit}
# 4. يقتصر وصول المشترك على:
#    - DNS (port 53)
#    - ICMP (ping)
#    - خادم الفوترة (${getServerIp()}) - استبدله بعنوان IP خادمك!
#    - Payment gateway (Midtrans, Xendit, Duitku)
# 5. تُحوَّل جميع طلبات HTTP/HTTPS إلى خادم الفوترة
# 
# طريقة الاختبار
# 1. سجّل الدخول عبر PPPoE بحساب مشترك معزول
# 2. افحص العنوان: /ppp active print (يجب أن يكون من pool-isolir)
# 3. افحص القائمة: /ip firewall address-list print where list=isolir
# 4. افتح المتصفح وحاول زيارة أي موقع
# 5. يجب أن يُعاد التوجيه إلى صفحة /isolated
# 
# تشخيص المشكلات
# - إذا فتح الإنترنت بالكامل: راجع ترتيب قواعد Firewall Filter
# - إذا تعذر السداد: راجع قائمة payment-gateways
# - إذا لم يُعد التوجيه: راجع ترتيب قواعد NAT
# 
# ============================================`;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-12 h-12 animate-spin text-brand-500 dark:text-brand-500 dark:drop- relative z-10" />
      </div>
    );
  }

  return (
    <div className="bg-background relative">
      <div className="relative z-10 max-w-7xl mx-auto">
        {/* Header */}
        <div className="mb-4">
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground mb-1.5 tracking-tight flex items-center gap-3">
            <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Server className="h-5 w-5" /></span>
            {t('isolation.mikrotikTitle')}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            {t('isolation.mikrotikSubtitle')}
          </p>
        </div>

        {/* Info Banner */}
        <div className="bg-primary/10 dark:bg-primary/20 border border-primary/30 dark:border-primary/40 rounded-lg p-3 mb-4">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-primary dark:text-violet-200 flex-shrink-0 mt-0.5" />
            <div className="text-xs text-foreground dark:text-violet-100">
              <p className="font-semibold mb-0.5">{t('isolation.autoScriptBanner')}</p>
              <p>
                {t('isolation.autoScriptDesc')}
              </p>
            </div>
          </div>
        </div>

        {/* IMPORTANT WARNING BOX - only shown when server IP is not explicitly configured */}
        {!settings.isolationServerIp && (
        <div className="bg-red-500/10 border border-red-500/50 rounded-lg p-4 mb-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-6 h-6 text-rose-700 dark:text-rose-400 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <h3 className="font-bold text-foreground mb-2 flex items-center gap-2">
                عنوان IP الخادم غير مضبوط بعد!
              </h3>
              <div className="space-y-2 text-sm text-muted-foreground/90">
                <p>
                  <strong>جدار MikroTik الناري لا يدعم اسم النطاق (Hostname)</strong>، بل يقبل عنوان IP فقط!
                </p>
                <p>
                  يستخدم السكربت حاليًا: <code className="bg-black/30 px-2 py-0.5 rounded text-red-500">{getServerIp()}</code> (مأخوذ من الرابط الأساسي، وقد يكون اسم نطاق وليس IP)
                </p>
                <p>
                  <strong className="text-rose-700 dark:text-rose-400">اضبط «عنوان IP الخادم (لـ MikroTik NAT)» في صفحة إعدادات العزل لضمان صحة السكربت!</strong>
                </p>
                <ul className="list-disc list-inside space-y-1 ml-4">
                  <li>مثال صحيح: <code className="bg-black/30 px-2 py-0.5 rounded text-green-500">192.0.2.10</code></li>
                  <li>مثال غير صحيح: <code className="bg-black/30 px-2 py-0.5 rounded text-red-500">billing.example.org</code></li>
                </ul>
                <p className="mt-3">
                  <strong>تحديد عنوان الخادم</strong>
                </p>
                <ul className="list-disc list-inside space-y-1 ml-4">
                  <li><strong>IP مباشر:</strong> عنوان IP العام للخادم أو الراوتر</li>
                  <li>عند استخدام VPN، اختر عنوان الخادم داخل النفق بعد التأكد من إمكانية الوصول إليه من الراوتر.</li>
                  <li>عند استخدام Cloudflare Tunnel، قد يشير النطاق إلى عناوين Cloudflare المشتركة. استخدم عنوان خادم الفوترة الذي يستطيع الراوتر الوصول إليه مباشرةً.</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
        )}

        <div className="grid md:grid-cols-2 gap-4 mb-4">
          {/* Current Settings */}
          <div className="ao-card p-4">
            <h3 className="font-semibold text-sm text-foreground mb-3 flex items-center gap-1.5">
              <Shield className="w-4 h-4" />
              {t('isolation.currentSettings')}
            </h3>
            <div className="space-y-2 text-xs">
              <div>
                <span className="text-muted-foreground dark:text-muted-foreground">IP Pool:</span>
                <p className="font-mono font-semibold">{settings.isolationIpPool}</p>
              </div>
              <div>
                <span className="text-muted-foreground dark:text-muted-foreground">Server IP (NAT):</span>
                <p className={`font-mono font-semibold ${settings.isolationServerIp ? 'text-green-500' : 'text-amber-500'}`}>
                  {settings.isolationServerIp || 'غير محدد — اضبطه في إعدادات العزل'}
                </p>
              </div>
              <div>
                <span className="text-muted-foreground dark:text-muted-foreground">Rate Limit:</span>
                <p className="font-mono font-semibold">{settings.isolationRateLimit}</p>
              </div>
              <div>
                <span className="text-muted-foreground dark:text-muted-foreground">Base URL:</span>
                <p className="font-mono font-semibold text-primary">{settings.baseUrl || 'Not configured'}</p>
              </div>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="ao-card p-4">
            <h3 className="font-semibold text-sm text-foreground mb-3">{t('isolation.quickActions')}</h3>
            <div className="space-y-2">
              <button
                onClick={() => downloadScript(completeScript, 'mikrotik-isolation-setup.rsc')}
                className="w-full flex items-center justify-center gap-1.5 ao-gradient-primary hover:brightness-110 text-white font-medium py-1.5 px-3 text-sm rounded-xl transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                {t('isolation.downloadCompleteScript')}
              </button>
              <button
                onClick={() => copyToClipboard(completeScript, 'complete')}
                className="w-full flex items-center justify-center gap-1.5 bg-muted hover:bg-muted/80 text-foreground font-medium py-1.5 px-3 text-sm rounded-lg transition-colors"
              >
                {copied === 'complete' ? (
                  <>
                    <CheckCircle className="w-3.5 h-3.5" />
                    {t('common.copied')}
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {t('isolation.copyAllScripts')}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Scripts */}
        <div className="space-y-6">
          {/* Script 1: IP Pool */}
          <ScriptCard
            title={t('isolation.createIpPool')}
            description={t('isolation.createIpPoolDesc')}
            script={ipPoolScript}
            icon={<Wifi className="w-5 h-5" />}
            copied={copied === 'pool'}
            onCopy={() => copyToClipboard(ipPoolScript, 'pool')}
            onDownload={() => downloadScript(ipPoolScript, '01-ip-pool.rsc')}
          />

          {/* Script 2: PPP Profile */}
          <ScriptCard
            title={t('isolation.createPppProfile')}
            description={t('isolation.createPppProfileDesc')}
            script={pppProfileScript}
            icon={<Server className="w-5 h-5" />}
            copied={copied === 'profile'}
            onCopy={() => copyToClipboard(pppProfileScript, 'profile')}
            onDownload={() => downloadScript(pppProfileScript, '02-ppp-profile.rsc')}
          />

          {/* Script 3: Firewall Filter */}
          <ScriptCard
            title={t('isolation.firewallFilter')}
            description={t('isolation.firewallFilterDesc')}
            script={firewallFilterScript}
            icon={<Shield className="w-5 h-5" />}
            copied={copied === 'filter'}
            onCopy={() => copyToClipboard(firewallFilterScript, 'filter')}
            onDownload={() => downloadScript(firewallFilterScript, '03-firewall-filter.rsc')}
          />

          {/* Script 4: Firewall NAT */}
          <ScriptCard
            title={t('isolation.firewallNat')}
            description={t('isolation.firewallNatDesc')}
            script={firewallNatScript}
            icon={<Code className="w-5 h-5" />}
            copied={copied === 'nat'}
            onCopy={() => copyToClipboard(firewallNatScript, 'nat')}
            onDownload={() => downloadScript(firewallNatScript, '04-firewall-nat.rsc')}
          />
        </div>

        {/* Tutorial Section */}
        <div className="mt-8 bg-card rounded-lg border border-border p-6">
          <h2 className="text-xl font-bold text-foreground mb-4 flex items-center gap-2">
            <BookOpen className="w-6 h-6" />
            {t('isolation.tutorialTitle')}
          </h2>

          <div className="space-y-6">
            <TutorialStep
              number={1}
              title={t('isolation.tutorialStep1')}
              description={t('isolation.tutorialStep1Desc')}
              code="ssh admin@192.168.1.1"
            />

            <TutorialStep
              number={2}
              title={t('isolation.tutorialStep2')}
              description={t('isolation.tutorialStep2Desc')}
              code="/import file=mikrotik-isolation-setup.rsc"
            />

            <TutorialStep
              number={3}
              title={t('isolation.tutorialStep3')}
              description={t('isolation.tutorialStep3Desc')}
              code={`/ip pool print
/ppp profile print
/ip firewall filter print
/ip firewall nat print`}
            />

            <TutorialStep
              number={4}
              title={t('isolation.tutorialStep4')}
              description={t('isolation.tutorialStep4Desc')}
              code={`# اضبط حساب المشترك على حالة منتهٍ في التطبيق
# انتظر تشغيل المهمة المجدولة أو نفّذها يدويًا
# سيحصل المشترك على IP من pool-isolir وتُقيّد صلاحياته`}
            />

            <TutorialStep
              number={5}
              title={t('isolation.tutorialStep5')}
              description={t('isolation.tutorialStep5Desc')}
              code={`/ppp active print
/log print where topics~"ppp"
/ip firewall connection print where src-address~"192.168.200"`}
            />
          </div>
        </div>

        {/* Tips */}
        <div className="mt-6 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4">
          <h3 className="font-semibold text-amber-800 dark:text-amber-300 mb-2">{t('isolation.tipsTitle')}</h3>
          <ul className="text-sm text-amber-700 dark:text-amber-400 space-y-1 list-disc list-inside">
            <li>{t('isolation.tipBackup')}</li>
            <li>{t('isolation.tipTestFirst')}</li>
            <li>{t('isolation.tipMonitorLog')}</li>
            <li>{t('isolation.tipAdjustFirewall')}</li>
            <li>{t('isolation.tipCheckBaseUrl')}</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

interface ScriptCardProps {
  title: string;
  description: string;
  script: string;
  icon: React.ReactNode;
  copied: boolean;
  onCopy: () => void;
  onDownload: () => void;
}

function ScriptCard({ title, description, script, icon, copied, onCopy, onDownload }: ScriptCardProps) {
  return (
    <div className="ao-card overflow-hidden">
      <div className="p-4 border-b border-border">
        <div className="flex items-start justify-between">
          <div className="flex items-start gap-3">
            <div className="text-primary dark:text-primary mt-1">
              {icon}
            </div>
            <div>
              <h3 className="font-semibold text-foreground">{title}</h3>
              <p className="text-sm text-muted-foreground dark:text-muted-foreground mt-1">{description}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={onCopy}
              className="p-2 hover:bg-accent rounded-lg transition-colors"
              title="Copy to clipboard"
            >
              {copied ? (
                <CheckCircle className="w-4 h-4 text-success" />
              ) : (
                <Copy className="w-4 h-4 text-muted-foreground dark:text-muted-foreground" />
              )}
            </button>
            <button
              onClick={onDownload}
              className="p-2 hover:bg-accent rounded-lg transition-colors"
              title="Download script"
            >
              <Download className="w-4 h-4 text-muted-foreground dark:text-muted-foreground" />
            </button>
          </div>
        </div>
      </div>
      <div className="p-4 bg-muted/50">
        <pre className="text-xs font-mono text-foreground overflow-x-auto whitespace-pre-wrap break-all">
          {script}
        </pre>
      </div>
    </div>
  );
}

interface TutorialStepProps {
  number: number;
  title: string;
  description: string;
  code?: string;
}

function TutorialStep({ number, title, description, code }: TutorialStepProps) {
  return (
    <div className="flex gap-4">
      <div className="flex-shrink-0">
        <div className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold">
          {number}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <h4 className="font-semibold text-foreground mb-1 break-words">{title}</h4>
        <p className="text-sm text-muted-foreground dark:text-muted-foreground mb-2">{description}</p>
        {code && (
          <pre className="text-xs font-mono bg-muted p-3 rounded-lg overflow-x-auto">
            {code}
          </pre>
        )}
      </div>
    </div>
  );
}
