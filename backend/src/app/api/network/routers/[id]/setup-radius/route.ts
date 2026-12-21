import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireRouterOperation } from '@/server/middleware/operation-access';
import { prisma } from '@/server/db/client';
import { radiusServerAddress, routerOsSecret, usableRadiusIPv4 } from '@/server/network/radius-endpoint';
import { decryptSecret } from '@/server/crypto/secret-vault';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requireRouterOperation(requirePermission('routers.manage'), params);
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id: routerId } = await params;

    const router = await prisma.router.findUnique({
      where: { id: routerId },
      include: {
        vpnClient: {
          include: {
            vpnServer: true,
          },
        },
      },
    });

    if (!router || router.id !== routerId) {
      return NextResponse.json({ error: 'Router not found' }, { status: 404 });
    }

    let radiusServerIp = radiusServerAddress();
    let nasSrcAddress = router.nasname;
    if (router.vpnClientId && !router.vpnClient) {
      return NextResponse.json({ error: 'راجع ربط عميل VPN بهذا الراوتر.' }, { status: 409 });
    }
    if (router.vpnClientId && router.vpnClient) {
      // Router terhubung via VPN Client
      const vpnType = (router.vpnClient.vpnType || '').toUpperCase()

      if (vpnType === 'WIREGUARD') {
        // WireGuard VPS mode: RADIUS server = VPS gateway IP (x.x.x.1)
        // Derived from the VPN server's subnet (e.g. 10.200.0.0/24 → 10.200.0.1)
        const subnet = router.vpnClient.vpnServer?.subnet || ''
        radiusServerIp = subnet.replace(/\.\d+\/\d+$/, '.1')
      } else {
        // PPP VPN: RADIUS server = VPN IP of the client marked as isRadiusServer
        const radiusServerVpn = await prisma.vpnClient.findFirst({
          where: { isRadiusServer: true, vpnServerId: router.vpnClient.vpnServerId },
        })
        if (radiusServerVpn) {
          radiusServerIp = radiusServerVpn.vpnIp
        }
      }

      // src-address = VPN IP of this NAS router so FreeRADIUS can match nasname
      nasSrcAddress = router.vpnClient.vpnIp || '';
    }
    if (!usableRadiusIPv4(radiusServerIp) || !usableRadiusIPv4(nasSrcAddress) || radiusServerIp === nasSrcAddress) {
      return NextResponse.json({ error: 'حدّد عنواني IPv4 مختلفين لخادم RADIUS ومصدر NAS يمكن الوصول إليهما عبر الشبكة.' }, { status: 400 });
    }
    if (router.nasname !== nasSrcAddress) {
      return NextResponse.json({ error: 'عنوان عميل VPN يختلف عن NAS. تحقق من مصدر الحزم وترجمة العناوين قبل توليد إعداد تلقائي.' }, { status: 409 });
    }
    const radiusSecret = routerOsSecret(decryptSecret(router.secret || ''));
    if (!radiusSecret) {
      return NextResponse.json(
        { error: 'السر المشترك (RADIUS Secret) غير مضبوط أو ضعيف؛ يرجى تعيين سر قوي في إعدادات الراوتر قبل التهيئة.' },
        { status: 400 }
      );
    }
    const radiusAuthPort = router.ports ? parseInt(router.ports.toString()) : 1812;
    const radiusAcctPort = 1813;
    const radiusCOAPort = 3799;

    const comment = 'SALFANET RADIUS - Auto Setup';

    // src-address selalu di-set (VPN maupun non-VPN) agar FreeRADIUS bisa match nasname
    const srcAddressParam = nasSrcAddress ? ` src-address=${nasSrcAddress}` : '';
    const srcAddressNote = router.vpnClientId
      ? `# NOTE: src-address=${nasSrcAddress} (VPN IP) مطلوب لتعريف هذا الجهاز لدى FreeRADIUS`
      : `# NOTE: src-address=${nasSrcAddress} مطلوب لإرسال الطلبات من العنوان المسجل في FreeRADIUS`;

    // Derive VPN gateway IP from RADIUS server IP (e.g. 10.20.30.10 → 10.20.30.1)
    // Needed because CoA packets from VPS may be masqueraded through VPN gateway
    const gatewayIp = radiusServerIp.replace(/\.\d+$/, '.1');
    const isVpnSetup = !!router.vpnClientId && gatewayIp !== radiusServerIp && gatewayIp !== nasSrcAddress;
    // Only add gateway entry when using VPN tunnel (gateway masquerade scenario)
    const gatewayRadiusEntry = isVpnSetup ? `
# 2b. إضافة سجل لبوابة VPN لترجمة عنوان طلبات CoA
# تنبيه، تُترجم عناوين طلبات الفصل الصادرة من الخادم عند مرورها ببوابة VPN
# يظهر عنوان البوابة src-address=${gatewayIp} لدى MikroTik عند ترجمة عنوان الخادم ${radiusServerIp}
/radius add address=${gatewayIp} secret=${radiusSecret} service=ppp,hotspot src-address=${nasSrcAddress} timeout=1100ms comment="CoA from VPS via gateway masquerade"
` : '';
    const gatewayFirewallRule = isVpnSetup ? `
# السماح لبوابة VPN بإرسال طلبات فصل CoA عند ترجمة العناوين
/ip firewall filter add chain=input protocol=udp src-address=${gatewayIp} dst-port=${radiusCOAPort} action=accept comment="SALFANET-RADIUS CoA via gateway ${gatewayIp}"
` : '';

    // Leave Message-Authenticator at the firmware's secure default on both versions.
    const buildScript = (rosVersion: 6 | 7) => {
      const mainRadiusLine = `/radius add address=${radiusServerIp} secret=${radiusSecret}${srcAddressParam} service=ppp,hotspot authentication-port=${radiusAuthPort} accounting-port=${radiusAcctPort} timeout=3s comment="${comment}"`;

      // Auth mode configuration
      const authMode = router.authMode === 'local' ? 'local' : 'radius';
      const _authModeComment = `# Authentication Mode: ${authMode.toUpperCase()}`;
      const authModeConfig = authMode === 'local'
        ? `# LOCAL ONLY — المصادقة محلية دون RADIUS
/ppp aaa set use-radius=no accounting=yes interim-update=5m`
        : `# RADIUS ONLY — كل عمليات المصادقة عبر FreeRADIUS
/ppp aaa set use-radius=yes accounting=yes interim-update=5m`;

      return `
# ============================================
# SALFANET RADIUS Setup Script (RouterOS ${rosVersion}.x)
# Router: ${router.name.replace(/[\x00-\x1f\x7f]/g, ' ')}
# Router NAS IP: ${nasSrcAddress || router.nasname}
# RADIUS Server: ${radiusServerIp}
# VPN Gateway: ${isVpnSetup ? gatewayIp : 'N/A (Public IP mode)'}
# Connection: ${router.vpnClientId ? 'VPN Tunnel' : 'Public IP'}
# Auth Mode: ${authMode.toUpperCase()}
# Generated: ${new Date().toISOString()}
# ============================================

# 1. إزالة إعدادات RADIUS السابقة إن وجدت
/radius remove [find where comment="SALFANET RADIUS - Auto Setup" || comment="CoA from VPS via gateway masquerade"]

${authMode === 'local' ? `# LOCAL MODE — تُستخدم المصادقة المحلية
${authModeConfig}` : `# 2. إضافة خادم RADIUS الرئيسي للمصادقة والمحاسبة وطلبات CoA
${srcAddressNote}
${mainRadiusLine}
${gatewayRadiusEntry}
# 3. تفعيل RADIUS لاتصالات PPP مع تحديث محاسبي كل خمس دقائق
${authModeConfig}`}

${authMode !== 'local' ? `
# 4. Enable RADIUS Incoming (CoA/Disconnect)
/radius incoming set accept=yes port=${radiusCOAPort}` : ''}

# 5. إنشاء نطاق عناوين PPP عند الحاجة
:if ([:len [/ip pool find name="pool-radius-default"]] = 0) do={
    /ip pool add name=pool-radius-default ranges=10.10.10.2-10.10.10.254 comment="SALFANET RADIUS"
}

# 6. إنشاء ملف PPP باسم salfanetradius عند الحاجة
:if ([:len [/ppp profile find name="salfanetradius"]] = 0) do={
    /ppp profile add name=salfanetradius local-address=10.10.10.1 remote-address=pool-radius-default use-compression=no use-encryption=no comment="SALFANET RADIUS Profile"
}

# 7. تفعيل RADIUS لكل ملفات تعريف خادم الهوتسبوت
${authMode !== 'local' ? '/ip hotspot profile set [find] use-radius=yes radius-accounting=yes radius-interim-update=5m' : '# Skipped — local auth mode'}

${authMode !== 'local' ? `
# ============================================
# FIREWALL RULES — RADIUS & CoA
# ============================================
# إزالة القواعد السابقة
/ip firewall filter remove [find where comment~"SALFANET-RADIUS"]

# السماح بطلبات التغيير والفصل من الخادم عبر UDP 3799
/ip firewall filter add chain=input protocol=udp src-address=${radiusServerIp} dst-port=${radiusCOAPort} action=accept comment="SALFANET-RADIUS CoA from ${radiusServerIp}"
${gatewayFirewallRule}
# السماح بردود المصادقة والمحاسبة عبر UDP 1812-1813
/ip firewall filter add chain=input protocol=udp src-address=${radiusServerIp} dst-port=${radiusAuthPort},${radiusAcctPort} action=accept comment="SALFANET-RADIUS Auth/Acct from ${radiusServerIp}"

# ============================================
# KEEPALIVE & NETWATCH — الكشف السريع عن انقطاع الاتصال
# ============================================
/tool netwatch remove [find where comment="SALFANET RADIUS Monitor"]
/tool netwatch add host=${radiusServerIp} interval=30s timeout=5s \\
    down-script="/log warning message=\\"SALFANET: RADIUS server ${radiusServerIp} غير متاح\\"" \\
    up-script="/log info message=\\"SALFANET: عاد خادم RADIUS ${radiusServerIp} إلى الخدمة\\"" \\
    comment="SALFANET RADIUS Monitor"` : ''}

# ============================================
# اكتمل الإعداد. للتحقق شغّل
# /radius print
# /ppp aaa print
# /radius incoming print
# /ppp profile print where name="salfanetradius"
${authMode !== 'local' ? '# /ip firewall filter print where comment~"SALFANET-RADIUS"\n# /tool netwatch print' : ''}
# ============================================
# الخطوة التالية إعداد العزل
# اضغط زر إعداد العزل على هذا الراوتر للحصول على
# قواعد جدار الحماية لعزل المشتركين.
# ============================================
`.trim();
    };

    const scriptRos6 = buildScript(6);
    const scriptRos7 = buildScript(7);
    // Keep backward-compat: default script = ROS 7
    const script = scriptRos7;

    // Generating a script for an assigned router cannot change machine-wide defaults.
    if (authCheck.isGlobal) {
      try {
        const existingRadiusGroup = await prisma.radgroupreply.findFirst({
          where: {
            groupname: 'radius-default',
            attribute: 'Mikrotik-Group',
          },
        });

        if (!existingRadiusGroup) {
          await prisma.radgroupreply.create({
            data: {
              groupname: 'radius-default',
              attribute: 'Mikrotik-Group',
              op: ':=',
              value: 'radius-default',
            },
          });
        }
      } catch (_dbError) {
        console.log('RADIUS DB sync skipped');
      }
    }

    return NextResponse.json({
      success: true,
      message: 'تم توليد سكربت RADIUS بنجاح. انسخه والصقه في طرفية MikroTik.',
      script,
      scriptRos6,
      scriptRos7,
      config: {
        radiusServer: radiusServerIp,
        nasSrcAddress: nasSrcAddress || null,
        authPort: radiusAuthPort.toString(),
        acctPort: radiusAcctPort.toString(),
        coaPort: radiusCOAPort.toString(),
        connectionType: router.vpnClientId ? 'VPN' : 'IP مباشر',
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json(
      {
        error: 'Failed to generate RADIUS script',
      },
      { status: 500 }
    );
  }
}
