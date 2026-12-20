import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireRouterOperation } from '@/server/middleware/operation-access';
import { prisma } from '@/server/db/client';
import { getCidrRange } from '@/server/services/isolation.service';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requireRouterOperation(requirePermission('routers.manage'), params);
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id } = await params;

    const router = await prisma.router.findUnique({
      where: { id },
      include: { vpnClient: { include: { vpnServer: true } } },
    });

    if (!router || router.id !== id) {
      return NextResponse.json({ error: 'Router not found' }, { status: 404 });
    }

    // Read isolation settings from company config
    const company = await prisma.company.findFirst({
      select: { isolationIpPool: true, isolationRateLimit: true, isolationServerIp: true },
    });
    const isolationCidr = company?.isolationIpPool || '192.168.200.0/24';
    const rateLimit = company?.isolationRateLimit || '64k/64k';
    const { startIp, endIp, gateway } = getCidrRange(isolationCidr);
    const cidrNetwork = isolationCidr; // e.g. 192.168.200.0/24
    const poolRange = `${startIp}-${endIp}`;

    // Determine billing server IP (RADIUS server = VPS public IP or VPN gateway)
    // Priority: env var > company.isolationServerIp > VPN gateway > 127.0.0.1 (last resort)
    let billingServerIp = process.env.VPS_IP || process.env.RADIUS_SERVER_IP || company?.isolationServerIp || '127.0.0.1';
    if (billingServerIp === '127.0.0.1') {
      console.warn('[SETUP-ISOLIR] No billing server IP configured — falling back to 127.0.0.1. Set VPS_IP env or isolationServerIp in company settings.');
    }
    const nasVpnIp = router.vpnClient?.vpnIp || router.nasname;
    if (router.vpnClientId && router.vpnClient) {
      const vpnType = (router.vpnClient.vpnType || '').toUpperCase();
      if (vpnType === 'WIREGUARD') {
        // VPS gateway IP = billing server
        const subnet = (router.vpnClient as any).vpnServer?.subnet || '10.200.0.0/24';
        billingServerIp = subnet.replace(/\.\d+\/\d+$/, '.1');
      } else {
        const radiusServerVpn = await prisma.vpnClient.findFirst({ where: { isRadiusServer: true } });
        if (radiusServerVpn) billingServerIp = radiusServerVpn.vpnIp;
      }
    }

    const script = `
# ============================================
# SALFANET Isolation Setup Script
# Router   : ${router.name}
# NAS IP   : ${nasVpnIp}
# Isolir IP: ${cidrNetwork}
# Billing  : ${billingServerIp}
# Generated: ${new Date().toISOString()}
# ============================================
# شغّل بعد اكتمال إعداد RADIUS.
# Compatible with RouterOS 6.x and 7.x

# ============================================
# 1. نطاق عناوين المشتركين المعزولين
# ============================================
:if ([:len [/ip pool find name="pool-isolir"]] = 0) do={
    /ip pool add name=pool-isolir ranges=${poolRange} comment="SALFANET RADIUS - Isolation Pool"
} else={
    /ip pool set [find name="pool-isolir"] ranges=${poolRange}
}

# ============================================
# 2. PPP Profile isolir
# يشير local-address إلى بوابة الراوتر على رابط PPP
# يشير remote-address إلى نطاق المشتركين المعزولين
# ============================================
:if ([:len [/ppp profile find name="isolir"]] = 0) do={
    /ppp profile add name=isolir local-address=${gateway} remote-address=pool-isolir rate-limit=${rateLimit} only-one=yes comment="SALFANET RADIUS - Isolation Profile"
} else={
    /ppp profile set [find name="isolir"] local-address=${gateway} remote-address=pool-isolir rate-limit=${rateLimit} only-one=yes
}

# ============================================
# 3. Firewall — Isolation Redirect & Walled Garden
# ============================================
# إزالة القواعد السابقة
/ip firewall filter remove [find where comment~"SALFANET-ISOLIR"]
/ip firewall nat remove [find where comment~"SALFANET-ISOLIR"]

# السماح للمشتركين المعزولين باستخدام DNS لحل اسم خادم التحويل
# استخدام قائمة src-address-list=isolir التي يحدّثها RADIUS ديناميكيًا
/ip firewall filter add chain=forward protocol=udp dst-port=53 src-address-list=isolir action=accept comment="SALFANET-ISOLIR Allow DNS UDP"
/ip firewall filter add chain=forward protocol=tcp dst-port=53 src-address-list=isolir action=accept comment="SALFANET-ISOLIR Allow DNS TCP"

# السماح بالوصول إلى خادم الفوترة عبر HTTP وHTTPS
/ip firewall filter add chain=forward dst-address=${billingServerIp} dst-port=80,443 protocol=tcp src-address-list=isolir action=accept comment="SALFANET-ISOLIR Allow billing"

# حجب بقية الإنترنت عن المشتركين المعزولين
/ip firewall filter add chain=forward src-address-list=isolir action=drop comment="SALFANET-ISOLIR Block internet"

# تطبيق الحجب على نطاق CIDR الثابت أيضًا للجلسات التي لم تحصل على قائمة عناوين
/ip firewall filter add chain=forward protocol=udp dst-port=53 src-address=${cidrNetwork} action=accept comment="SALFANET-ISOLIR Allow DNS UDP (CIDR fallback)"
/ip firewall filter add chain=forward protocol=tcp dst-port=53 src-address=${cidrNetwork} action=accept comment="SALFANET-ISOLIR Allow DNS TCP (CIDR fallback)"
/ip firewall filter add chain=forward dst-address=${billingServerIp} dst-port=80,443 protocol=tcp src-address=${cidrNetwork} action=accept comment="SALFANET-ISOLIR Allow billing (CIDR fallback)"
/ip firewall filter add chain=forward src-address=${cidrNetwork} action=drop comment="SALFANET-ISOLIR Block internet (CIDR fallback)"

# تحويل HTTP للمشترك المعزول إلى صفحة ‎/isolated في خادم الفوترة
/ip firewall nat add action=dst-nat chain=dstnat dst-port=80 protocol=tcp src-address-list=isolir to-addresses=${billingServerIp} to-ports=80 comment="SALFANET-ISOLIR Redirect HTTP to billing"
/ip firewall nat add action=dst-nat chain=dstnat dst-port=80 protocol=tcp src-address=${cidrNetwork} to-addresses=${billingServerIp} to-ports=80 comment="SALFANET-ISOLIR Redirect HTTP to billing (CIDR fallback)"

# ============================================
# 4. إعداد مسار الخادم على خادم VPS فقط
# ============================================
# لتمكين خادم الفوترة من الوصول إلى المشتركين المعزولين
#   sudo ip route add ${cidrNetwork} via ${nasVpnIp} dev wg0
# أضف الأمر إلى ‎/etc/rc.local أو قسم PostUp في ‎/etc/wireguard/wg0.conf لحفظه بعد إعادة التشغيل.
# ============================================

# ============================================
# اكتمل الإعداد. للتحقق شغّل
# /ip pool print where name="pool-isolir"
# /ppp profile print where name="isolir"
# /ip firewall filter print where comment~"SALFANET-ISOLIR"
# /ip firewall nat print where comment~"SALFANET-ISOLIR"
# ============================================
`.trim();

    return NextResponse.json({
      success: true,
      message: 'تم توليد سكربت العزل بنجاح. انسخه والصقه في طرفية MikroTik.',
      script,
      config: {
        cidr: cidrNetwork,
        poolRange,
        gateway,
        rateLimit,
        billingServer: billingServerIp,
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json(
      { error: 'Failed to generate isolir script' },
      { status: 500 }
    );
  }
}
