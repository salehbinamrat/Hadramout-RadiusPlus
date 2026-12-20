import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireRouterOperation } from '@/server/middleware/operation-access';
import { prisma } from '@/server/db/client';
import * as os from 'os';
import { decryptSecret } from '@/server/crypto/secret-vault';

// Check if a string is a valid IP address (IPv4)
function _isValidIp(host: string): boolean {
  const ipv4 = /^(\d{1,3}\.){3}\d{1,3}$/;
  if (ipv4.test(host)) {
    return host.split('.').every(octet => parseInt(octet) >= 0 && parseInt(octet) <= 255);
  }
  return false;
}

// Auto-detect server IP from network interfaces
// Priority: private/local IPs (192.168.x.x, 10.x.x.x, 172.16-31.x.x) over public IPs
// because MikroTik typically reaches the VPS via local network/VPN, not public IP.
// Public IPs often point to Cloudflare proxy or NAT gateway which don't work for RADIUS UDP.
function isPrivateIp(ip: string): boolean {
  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('172.')) {
    const second = parseInt(ip.split('.')[1], 10);
    return second >= 16 && second <= 31;
  }
  return false;
}

function getServerIp(): string {
  const interfaces = os.networkInterfaces();
  const allIps: { ip: string; private: boolean; internal: boolean }[] = [];
  for (const name of Object.keys(interfaces)) {
    // Skip docker/bridge/veth interfaces — they're not reachable from MikroTik
    if (/^(docker|br-|veth|virbr)/.test(name)) continue;
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        allIps.push({ ip: iface.address, private: isPrivateIp(iface.address), internal: iface.internal });
      }
    }
  }
  // Prefer private IPs (MikroTik reaches VPS via local network)
  const privateIp = allIps.find(i => i.private);
  if (privateIp) return privateIp.ip;
  // Fallback to first non-internal IP
  const firstIp = allIps[0];
  if (firstIp) return firstIp.ip;
  return '127.0.0.1';
}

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

    // Determine RADIUS server IP based on connection type
    // Priority: auto-detect private IP from network interfaces → RADIUS_SERVER_IP env → VPS_IP env
    // IMPORTANT: Jangan pakai domain (NEXTAUTH_URL hostname) karena:
    // 1. Domain bisa resolve ke Cloudflare proxy IP (104.x.x.x) yang tidak support RADIUS UDP
    // 2. MikroTik /radius add butuh IP asli yang reachable via local network/VPN
    // 3. Cloudflare proxy hanya untuk HTTP/HTTPS, bukan UDP 1812/1813/3799
    //
    // LOGIC: Auto-detect private IP (192.168.x.x, 10.x.x.x) lebih diprioritaskan
    // dari env RADIUS_SERVER_IP karena MikroTik biasanya di jaringan lokal yang sama
    // dengan VPS. Env RADIUS_SERVER_IP sering diset ke IP publik (untuk Cloudflare/NAT)
    // yang TIDAK bisa dipakai untuk RADIUS UDP traffic.
    const detectedIp = getServerIp();
    const envRadiusIp = process.env.RADIUS_SERVER_IP || process.env.VPS_IP;
    // Use detected private IP if available, otherwise fall back to env
    let radiusServerIp = isPrivateIp(detectedIp) ? detectedIp : (envRadiusIp || detectedIp);
    let nasSrcAddress = ''; // VPN IP of the router (NAS), used as src-address in /radius add

    // LOGIC:
    // - Jika router MENGGUNAKAN VPN Client → pakai VPN IP dari isRadiusServer
    // - Jika router TIDAK menggunakan VPN Client (IP Publik) → pakai IP VPS publik
    
    if (router.vpnClientId && router.vpnClient) {
      // Router terhubung via VPN Client
      const vpnType = (router.vpnClient.vpnType || '').toUpperCase()

      if (vpnType === 'WIREGUARD') {
        // WireGuard VPS mode: RADIUS server = VPS gateway IP (x.x.x.1)
        // Derived from the VPN server's subnet (e.g. 10.200.0.0/24 → 10.200.0.1)
        const subnet = (router.vpnClient as any).vpnServer?.subnet || '10.200.0.0/24'
        radiusServerIp = subnet.replace(/\.\d+\/\d+$/, '.1')
      } else {
        // PPP VPN: RADIUS server = VPN IP of the client marked as isRadiusServer
        const radiusServerVpn = await prisma.vpnClient.findFirst({
          where: { isRadiusServer: true },
        })
        if (radiusServerVpn) {
          radiusServerIp = radiusServerVpn.vpnIp
        }
      }

      // src-address = VPN IP of this NAS router so FreeRADIUS can match nasname
      nasSrcAddress = router.vpnClient.vpnIp || '';
    } else {
      // Non-VPN (direct/public IP): src-address = nasname (IP registered in FreeRADIUS)
      // PENTING: Tanpa src-address, MikroTik memilih source IP otomatis dari routing table
      // yang mungkin berbeda dari nasname → FreeRADIUS menolak ("unknown client")
      nasSrcAddress = router.nasname;
    }

    const radiusSecret = decryptSecret(router.secret || '').trim();
    if (!radiusSecret || radiusSecret.length < 6 || radiusSecret === 'secret123') {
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
    const isVpnSetup = !!router.vpnClientId;
    // Only add gateway entry when using VPN tunnel (gateway masquerade scenario)
    // ROS 6: no require-message-auth param | ROS 7: require-message-auth=no
    const gatewayRadiusEntryRos6 = isVpnSetup ? `
# 2b. إضافة سجل لبوابة VPN لترجمة عنوان طلبات CoA
# تنبيه، تُترجم عناوين طلبات الفصل الصادرة من الخادم عند مرورها ببوابة VPN
# يظهر عنوان البوابة src-address=${gatewayIp} لدى MikroTik عند ترجمة عنوان الخادم ${radiusServerIp}
/radius add address=${gatewayIp} secret=${radiusSecret} service=ppp,hotspot,login,wireless src-address=${nasSrcAddress} timeout=1100ms comment="CoA from VPS via gateway masquerade"
` : '';
    const gatewayRadiusEntryRos7 = isVpnSetup ? `
# 2b. إضافة سجل لبوابة VPN لترجمة عنوان طلبات CoA
# تنبيه، تُترجم عناوين طلبات الفصل الصادرة من الخادم عند مرورها ببوابة VPN
# يظهر عنوان البوابة src-address=${gatewayIp} لدى MikroTik عند ترجمة عنوان الخادم ${radiusServerIp}
/radius add address=${gatewayIp} secret=${radiusSecret} service=ppp,hotspot,login,wireless src-address=${nasSrcAddress} timeout=1100ms require-message-auth=no comment="CoA from VPS via gateway masquerade"
` : '';

    const gatewayFirewallRule = isVpnSetup ? `
# السماح لبوابة VPN بإرسال طلبات فصل CoA عند ترجمة العناوين
/ip firewall filter add chain=input protocol=udp src-address=${gatewayIp} dst-port=${radiusCOAPort} action=accept comment="SALFANET-RADIUS CoA via gateway ${gatewayIp}"
` : '';

    // Generate MikroTik script — two versions: ROS 6 (no require-message-auth) and ROS 7
    const buildScript = (rosVersion: 6 | 7) => {
      const mainRadiusLine = rosVersion === 7
        ? `/radius add address=${radiusServerIp} secret=${radiusSecret}${srcAddressParam} service=ppp,hotspot,login,wireless authentication-port=${radiusAuthPort} accounting-port=${radiusAcctPort} timeout=3s require-message-auth=no comment="${comment}"`
        : `/radius add address=${radiusServerIp} secret=${radiusSecret}${srcAddressParam} service=ppp,hotspot,login,wireless authentication-port=${radiusAuthPort} accounting-port=${radiusAcctPort} timeout=3s comment="${comment}"`;
      const gatewayRadiusEntry = rosVersion === 7 ? gatewayRadiusEntryRos7 : gatewayRadiusEntryRos6;

      // Auth mode configuration
      const authMode = router.authMode || 'radius';
      const _authModeComment = `# Authentication Mode: ${authMode.toUpperCase()}`;
      const authModeConfig = authMode === 'local'
        ? `# LOCAL ONLY — المصادقة محلية دون RADIUS
/ppp aaa set use-radius=no accounting=yes interim-update=5m`
        : `# RADIUS ONLY — كل عمليات المصادقة عبر FreeRADIUS
/ppp aaa set use-radius=yes accounting=yes interim-update=5m`;

      return `
# ============================================
# SALFANET RADIUS Setup Script (RouterOS ${rosVersion}.x)
# Router: ${router.name}
# Router NAS IP: ${nasSrcAddress || router.nasname}
# RADIUS Server: ${radiusServerIp}
# VPN Gateway: ${isVpnSetup ? gatewayIp : 'N/A (Public IP mode)'}
# Connection: ${router.vpnClientId ? 'VPN Tunnel' : 'Public IP'}
# Auth Mode: ${authMode.toUpperCase()}
# Generated: ${new Date().toISOString()}
# ============================================

# 1. إزالة إعدادات RADIUS السابقة إن وجدت
/radius remove [find where comment~"SALFANET" || comment~"Auto Setup" || comment~"gateway masquerade"]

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
${authMode !== 'local' ? '/ip hotspot profile set [find] use-radius=yes' : '# Skipped — local auth mode'}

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
/tool netwatch remove [find where comment~"SALFANET"]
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
        radiusSecret: radiusSecret,
        connectionType: router.vpnClientId ? 'VPN' : 'Public IP',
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
