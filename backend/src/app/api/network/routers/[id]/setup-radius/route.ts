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

    if (!router.isActive || router.authMode === 'local') {
      return NextResponse.json({error:'يلزم راوتر نشط في وضع RADIUS. عند الرجوع للوضع المحلي استعد إعدادات الخدمة السابقة من نسختك.'},{status:409});
    }
    const body = await request.json().catch(()=>null);
    const service = body?.service;
    const server = body?.server;
    const profile = body?.profile;
    const safeName = (v:unknown):v is string => typeof v==='string' && v===v.trim() && /^[a-zA-Z0-9_. -]{1,64}$/.test(v);
    if (service==='hotspot' ? !safeName(server)||!safeName(profile) :
        service!=='ppp'||body?.confirmPpp!==true) {
      return NextResponse.json({error:'حدد خادم الهوتسبوت وملف التعريف بأسماء إنجليزية سليمة، أو أكد إعداد PPP.'},{status:400});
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
        if (!radiusServerVpn) return NextResponse.json({error:'حدّد خادم RADIUS في شبكة VPN نفسها.'},{status:409});
        radiusServerIp = radiusServerVpn.vpnIp;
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

    if (!Number.isInteger(radiusAuthPort)||radiusAuthPort<1||radiusAuthPort>65535)
      return NextResponse.json({error:'منفذ مصادقة غير صالح.'},{status:400});

    // The preview never mutates SQL or RouterOS. Reject shared profiles and
    // pre-existing destinations instead of changing another operator's entry.
    const hotspot = service==='hotspot';
    const preconditions = hotspot ? [
      `:local hrProfile [/ip hotspot profile find where name="${profile}"]`,
      ':if ([:len $hrProfile] != 1) do={ :error "Unknown HotSpot profile" }',
      `:if ([:len [/ip hotspot find where name="${server}" and profile="${profile}"]] != 1) do={ :error "Check HotSpot server and profile" }`,
      `:if ([:len [/ip hotspot find where profile="${profile}"]] != 1) do={ :error "Shared HotSpot profile" }`,
    ] : [];
    const selector = hotspot ? ` called-id="${server}"` : '';
    const script = [
      '{', ...preconditions,
      `:if ([:len [/radius find where address=${radiusServerIp}]] > 0) do={ :error "Review existing RADIUS destination" }`,
      `/radius add address=${radiusServerIp} secret=${radiusSecret} src-address=${nasSrcAddress} service=${service}${selector} authentication-port=${radiusAuthPort} accounting-port=${radiusAcctPort} timeout=3s comment="Hadramout ${service}"`,
      hotspot ? '/ip hotspot profile set $hrProfile use-radius=yes radius-accounting=yes radius-interim-update=5m'
        : '/ppp aaa set use-radius=yes accounting=yes interim-update=5m',
      '}',
    ].join('\n');

    return NextResponse.json({
      success: true,
      message: 'تم توليد سكربت RADIUS بنجاح. انسخه والصقه في طرفية MikroTik.',
      script,
      scriptRos6:script,
      scriptRos7:script,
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
        error: 'تعذّر إعداد المعاينة.',
      },
      { status: 500 }
    );
  }
}
