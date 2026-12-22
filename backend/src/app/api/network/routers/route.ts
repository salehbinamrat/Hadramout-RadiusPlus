import { NextRequest, NextResponse } from 'next/server';
import { reloadFreeRadius } from '@/server/services/radius/freeradius.service';
import { logActivity } from '@/server/services/activity-log.service';
import { requireAnyPermission, requirePermission } from '@/server/middleware/api-auth';
import { hasPermission, isSuperAdmin } from '@/server/auth/permissions';
import crypto from 'crypto';
import { radiusServerAddress } from '@/server/network/radius-endpoint';
import { isIP } from 'node:net';
import { createRouterFields, updateRouterFields, changedRouterFields, verifyRouterApi } from '@/server/services/router-settings';
import { prisma } from '@/server/db/client';
import { encryptSecretIfConfigured } from '@/server/crypto/secret-vault';
import { cacheAside, invalidateKey, CACHE_KEYS, CACHE_TTL } from '@/server/cache/redis';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter, intersectRouterScope } from '@/server/auth/tenant-scope';

async function applyNasChanges() {
  try {
    await reloadFreeRadius();
    return null;
  } catch {
    console.error('[NAS] Saved router change but FreeRADIUS synchronization failed');
    return 'حُفظ التغيير في قاعدة البيانات وتعذّر تطبيقه على FreeRADIUS. تحقق من أداة مزامنة NAS ثم أعد التشغيل من صفحة FreeRADIUS دون تكرار الإضافة.';
  }
}

function invalidNas(address: string, secret: string) {
  if (!isIP(address) || /^(127\.|0\.0\.0\.0$|::1?$)|%/.test(address))
    return NextResponse.json({ error: 'أدخل عنوان IP الفعلي لمصدر حزم RADIUS من الراوتر. لا تستخدم عنوان الاسترجاع المحلي.' }, { status: 400 });
  if (!/^[ -~]{1,128}$/.test(secret) || /["\\{}\x60]/.test(secret))
    return NextResponse.json({ error: 'مفتاح RADIUS غير متوافق مع ملف العملاء. استخدم حتى 128 محرفًا إنجليزيًا دون علامات اقتباس أو أقواس معقوفة أو شرطة عكسية.' }, { status: 400 });
  return null;
}

// GET - Load all routers
// Customer, voucher and hotspot pages need the router names for their
// filters and forms; those roles get the list without credentials (API
// password, RADIUS secret, VPN logins). The full list needs routers.view.
export async function GET(request: Request) {
  const authCheck = await requireAnyPermission(['routers.view', 'customers.view', 'vouchers.view', 'hotspot.view']);
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) {
    return NextResponse.json({ error: 'ليس لديك صلاحية عرض الراوترات.' }, { status: 403 });
  }
  try {
    if (new URL(request.url).searchParams.get('view') === 'picker') {
      const scope = intersectRouterScope(operatorScope, null, 'id');
      if (!scope.allowed) {
        return NextResponse.json({ error: 'لا توجد شبكة مصرّح بها.' }, { status: 403 });
      }
      const routers = await prisma.router.findMany({
        where: scope.where,
        select: { id: true, name: true, shortname: true, isActive: true, authMode: true },
        orderBy: { createdAt: 'desc' },
      });
      return NextResponse.json({ routers, canChooseAllRadius: operatorScope.isGlobal }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const fullAccess = (await isSuperAdmin(authCheck.userId)) || (await hasPermission(authCheck.userId, 'routers.view'));
    const radiusServerIp = radiusServerAddress();

    // Cache routers + vpnClients (static data, rarely changes)
    const cached = await cacheAside(
      CACHE_KEYS.routers,
      CACHE_TTL.static,
      async () => {
        const routers = await prisma.router.findMany({
          include: {
            vpnClient: {
              select: {
                id: true,
                name: true,
                vpnIp: true,
              }
            }
          },
          orderBy: { createdAt: 'desc' },
        });

        const vpnClients = await prisma.vpnClient.findMany({
          select: {
            id: true,
            name: true,
            vpnIp: true,
            isRadiusServer: true,
            apiUsername: true,
            apiPassword: true,
          },
          orderBy: { name: 'asc' },
        });

        // Attach nasSecret + credentials from linked router (NAS) entry
        const clientIds = vpnClients.map((c: { id: string }) => c.id)
        const nasEntries = clientIds.length > 0
          ? await prisma.router.findMany({
              where: { vpnClientId: { in: clientIds } },
              select: { vpnClientId: true, secret: true, username: true, password: true },
            })
          : []
        type NasEntry = { vpnClientId: string | null; secret: string; username: string | null; password: string | null }
        const nasMap = new Map(nasEntries.map((n: NasEntry) => [n.vpnClientId, n]))
        const vpnClientsWithSecret = vpnClients.map((c: { id: string; name: string; vpnIp: string; isRadiusServer: boolean; apiUsername: string | null; apiPassword: string | null }) => {
          const nas = nasMap.get(c.id)
          return {
            ...c,
            nasSecret: nas?.secret ?? null,
            resolvedUsername: c.apiUsername ?? nas?.username ?? null,
            resolvedPassword: c.apiPassword ?? nas?.password ?? null,
          }
        })

        const routersWithServer = routers.map(router => ({
          ...router,
          ports: router.ports || 1812,
        }));

        return { routers: routersWithServer, vpnClients: vpnClientsWithSecret };
      }
    );

    const scopedRouters = cached.routers.filter((r) => canAccessRouter(operatorScope, r.id));

    // Redact router credentials (RADIUS secret & MikroTik API password) from list responses (Order 02 — P0)
    const routersWithServerIp = scopedRouters.map(({ secret, password, ...router }) => ({
      ...router,
      community: undefined,
      hasSecret: Boolean(secret),
      hasPassword: Boolean(password),
      radiusServerIp: radiusServerIp,
    }));

    if (!fullAccess) {
      const names = scopedRouters.map((r) => ({
        id: r.id,
        name: r.name,
        shortname: r.shortname,
        nasname: r.nasname,
        ipAddress: r.ipAddress,
        isActive: r.isActive,
        authMode: r.authMode,
      }));
      return NextResponse.json({ routers: names, vpnClients: [] }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    // Scope VPN clients strictly to authorized routers (global SUPER_ADMIN sees all) and redact passwords/secrets
    const allowedVpnIds = new Set(scopedRouters.map((r) => r.vpnClientId).filter(Boolean));
    const scopedVpnClients = cached.vpnClients
      .filter((c) => operatorScope.isGlobal || allowedVpnIds.has(c.id))
      .map(({ apiPassword, nasSecret, resolvedPassword, ...safeClient }) => ({
        ...safeClient,
        hasApiPassword: Boolean(apiPassword || resolvedPassword),
        hasNasSecret: Boolean(nasSecret),
      }));

    return NextResponse.json({ routers: routersWithServerIp, vpnClients: scopedVpnClients, radiusServerIp },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    console.error('Load routers error');
    return NextResponse.json({ error: 'Failed to load routers' }, { status: 500 });
  }
}

function sanitizeRouterResponse<T extends Record<string, any>>(router: T) {
  const { secret, password, community: _community, ...safe } = router;
  return {
    ...safe,
    hasSecret: Boolean(secret),
    hasPassword: Boolean(password),
  };
}

// POST - Add new router
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('routers.manage');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;
  const operatorScope = await resolveSessionOperatorScope(session);
  if (operatorScope.isDenied || !operatorScope.isGlobal) {
    return NextResponse.json({ error: 'إضافة راوتر NAS جديد متاحة للمدير العام فقط.' }, { status: 403 });
  }
  try {
    const parsed = createRouterFields.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'راجع بيانات الجهاز والعنوان والمنفذ والإحداثيات.' }, { status: 400 });
    const { name, ipAddress, nasIpAddress, username, password, port, secret, latitude, longitude,
      vpnClientId, type = 'mikrotik', authMode, description } = parsed.data;
    const isMikrotik = type === 'mikrotik';
    if (isMikrotik && (!username || !password?.trim())) {
      return NextResponse.json({ error: 'اسم المستخدم وكلمة المرور مطلوبان لراوتر MikroTik.' }, { status: 400 });
    }
    const portInt = isMikrotik ? port ?? 8728 : 8728;

    // Auto-generate secret if not provided; reject hardcoded default secret123
    const trimmedSecret = typeof secret === 'string' ? secret.trim() : '';
    if (trimmedSecret.toLowerCase() === 'secret123') {
      return NextResponse.json(
        { error: 'لا يُسمح باستخدام سر RADIUS الافتراضي الضعيف (secret123). أدخل سراً قوياً أو اتركه فارغاً لتوليده تلقائياً.' },
        { status: 400 },
      );
    }
    const finalSecret = trimmedSecret || crypto.randomBytes(16).toString('hex');

    // Generate shortname from name (remove spaces, lowercase)
    const shortname = name.toLowerCase().replace(/[^a-z0-9]/g, '') || crypto.randomUUID().slice(0, 12);
    
    // nasname = IP yang digunakan FreeRADIUS untuk autentikasi (IP publik/VPN source)
    // ipAddress = IP untuk koneksi API MikroTik
    // Jika nasIpAddress tidak diisi, gunakan ipAddress sebagai default
    const nasname = nasIpAddress || parsed.data.nasname || ipAddress;

    const invalid = invalidNas(nasname, finalSecret);
    if (invalid) return invalid;
    const existingRouter = await prisma.router.findFirst({
      where: { OR: [{ nasname }, { ipAddress: nasname }, { nasname: ipAddress }] }, select: { id: true },
    });

    if (existingRouter) {
      return NextResponse.json(
        { 
          error: 'العنوان يتداخل مع عنوان مصدر راوتر آخر. راجع تعريفات NAS.',
        },
        { status: 409 }
      );
    }

    const storedPassword = isMikrotik ? encryptSecretIfConfigured(password ?? null) : null;
    const testApi = isMikrotik && !vpnClientId;
    if (testApi && !(await verifyRouterApi({ ipAddress, username: username ?? null, password: storedPassword, port: portInt }))) {
      return NextResponse.json({ error: 'تعذّر التحقق من اتصال MikroTik وهويته.' }, { status: 400 });
    }

    const router = await prisma.router.create({
      data: {
        id: crypto.randomUUID(),
        name,
        nasname,           // IP untuk FreeRADIUS client (IP publik/VPN)
        shortname,
        type,
        authMode: isMikrotik ? authMode || 'radius' : 'radius',
        ipAddress,         // IP untuk koneksi API MikroTik
        username: isMikrotik ? username || null : null,
        password: storedPassword,
        port: portInt,
        secret: finalSecret,
        ports: 1812, // RADIUS auth port
        description: description || null,
        latitude: latitude ?? null,
        longitude: longitude ?? null,
        vpnClientId: vpnClientId || null,
        isActive: true,
      },
    });

    const radiusWarning = await applyNasChanges();

    // Log activity
    try {
      await logActivity({
        userId: authCheck.userId,
        username: (session?.user as any)?.username || 'Admin',
        userRole: (session?.user as any)?.role,
        action: 'ADD_ROUTER',
        description: `Added new router: ${name}`,
        module: 'network',
        status: radiusWarning ? 'warning' : 'success',
        request,
        metadata: {
          routerId: router.id,
          routerName: name,
          ipAddress,
          nasIpAddress: nasname,
        },
      });
    } catch {
      console.error('Activity log error');
    }

    await invalidateKey(CACHE_KEYS.routers);

    return NextResponse.json({
      success: !radiusWarning, radiusWarning,
      router: sanitizeRouterResponse(router),
      apiVerified: testApi,
      message: radiusWarning || (testApi ? 'تم تسجيل الراوتر والتحقق من الاتصال.' : 'تم تسجيل الجهاز.'),
    });
  } catch {
    console.error('Add router error');
    return NextResponse.json({ error: 'Failed to add router' }, { status: 500 });
  }
}

// PUT - Update router
export async function PUT(request: NextRequest) {
  const authCheck = await requirePermission('routers.manage');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;
  const operatorScope = await resolveSessionOperatorScope(session);
  if (operatorScope.isDenied) {
    return NextResponse.json({ error: 'ليس لديك صلاحية تعديل الراوترات.' }, { status: 403 });
  }
  try {
    const parsed = updateRouterFields.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'راجع بيانات الجهاز والعنوان والمنفذ والإحداثيات.' }, { status: 400 });
    const { id, secret, expectedUpdatedAt } = parsed.data;
    if (!canAccessRouter(operatorScope, id)) {
      return NextResponse.json({ error: 'ليس لديك صلاحية تعديل هذا الراوتر.' }, { status: 403 });
    }
    if (typeof secret === 'string' && secret.trim().toLowerCase() === 'secret123') {
      return NextResponse.json(
        { error: 'لا يُسمح باستخدام سر RADIUS الافتراضي الضعيف (secret123).' },
        { status: 400 },
      );
    }

    const currentRouter = await prisma.router.findUnique({ where: { id } });
    if (!currentRouter || currentRouter.id !== id) return NextResponse.json({ error: 'لم يُعثر على الراوتر.' }, { status: 404 });
    if (expectedUpdatedAt && Date.parse(expectedUpdatedAt) !== currentRouter.updatedAt.getTime()) {
      return NextResponse.json({ error: 'تغيّرت بيانات الراوتر. حدّث القائمة قبل الحفظ.' }, { status: 409 });
    }
    const data = changedRouterFields(currentRouter, parsed.data);
    // Never redirect an assigned router's saved credentials or RADIUS ownership
    // to another device via a partial edit, even when its old ID is in scope.
    if (!operatorScope.isGlobal && ['type', 'ipAddress', 'nasname', 'port', 'vpnClientId'].some(key => key in data)) {
      return NextResponse.json({ error: 'تغيير وجهة الراوتر أو ربط الشبكة متاح للمدير العام فقط.' }, { status: 403 });
    }
    if (!Object.keys(data).length) {
      return NextResponse.json({ success: true, router: sanitizeRouterResponse(currentRouter), changed: false });
    }
    const settings = { ...currentRouter, ...data };
    if (['nasname', 'secret', 'isActive', 'authMode'].some(key => key in data) && settings.isActive && settings.authMode === 'radius') {
      const invalid = invalidNas(settings.nasname, data.secret || 'unchanged');
      if (invalid) return invalid;
    }
    if (('nasname' in data || 'ipAddress' in data) && await prisma.router.findFirst({
      where: { id: { not: id }, OR: [{ nasname: settings.nasname }, { ipAddress: settings.nasname }, { nasname: settings.ipAddress ?? '' }] },
      select: { id: true },
    })) return NextResponse.json({ error: 'العنوان يتداخل مع راوتر آخر. راجع عنوان مصدر NAS.' }, { status: 409 });
    const isMikrotik = settings.type === 'mikrotik';
    const connectionChanged = ['type', 'ipAddress', 'username', 'password', 'port', 'vpnClientId'].some(key => key in data);
    if (isMikrotik && connectionChanged) {
      if (!settings.username || !settings.password) {
        return NextResponse.json({ error: 'أدخل بيانات اتصال MikroTik لإتمام التغيير.' }, { status: 400 });
      }
      if (!settings.vpnClientId && !(await verifyRouterApi(settings))) {
        return NextResponse.json({ error: 'تعذّر التحقق من الاتصال بعد التغيير. لم يُحفظ التعديل.' }, { status: 400 });
      }
    }

    const router = await prisma.router.update({
      where: { id, updatedAt: currentRouter.updatedAt },
      data,
    });
    const { name, ipAddress, nasname: nasIpAddress, authMode, isActive, vpnClientId } = data;

    // Changing the router mode cannot transfer account ownership or
    // authorize a bulk disconnect. Dedicated maintenance routes review
    // subscribers individually and report their actual outcomes.
    const authModeChanged = isMikrotik && authMode && currentRouter.authMode && authMode !== currentRouter.authMode;
    const migrationSummary = authModeChanged
      ? { triggered: false, mode: `${currentRouter.authMode}→${authMode}`, usersAffected: 0 }
      : null;

    // Display-only changes never require a RADIUS restart or router connection.
    const radiusWarning = ['nasname', 'secret', 'isActive', 'type', 'authMode', 'vpnClientId'].some(key => key in data)
      ? await applyNasChanges() : null;

    // Log activity
    try {
      await logActivity({
        userId: authCheck.userId,
        username: (session?.user as any)?.username || 'Admin',
        userRole: (session?.user as any)?.role,
        action: 'UPDATE_ROUTER',
        description: `Updated router: ${router.name}`,
        module: 'network',
        status: radiusWarning ? 'warning' : 'success',
        request,
        metadata: {
          routerId: router.id,
          routerName: router.name,
          changes: {
            name: name || undefined,
            ipAddress: ipAddress || undefined,
            nasIpAddress: nasIpAddress || undefined,
            isActive: isActive !== undefined ? isActive : undefined,
            authModeChanged: authModeChanged || undefined,
            authModeMigration: migrationSummary || undefined,
          },
        },
      });
    } catch {
      console.error('Activity log error');
    }

    // Return updated router with vpnClient included for frontend RADIUS script refresh
    const updatedRouter = await prisma.router.findUnique({
      where: { id },
      include: { vpnClient: { select: { id: true, name: true, vpnIp: true } } },
    });
    await invalidateKey(CACHE_KEYS.routers);
    return NextResponse.json({
      success: !radiusWarning, radiusWarning,
      router: sanitizeRouterResponse((updatedRouter ?? router) as Record<string, any>),
      vpnClientChanged: vpnClientId !== undefined,
      authModeMigration: migrationSummary,
    });
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2025') {
      return NextResponse.json({ error: 'تغيّرت بيانات الراوتر. حدّث القائمة قبل الحفظ.' }, { status: 409 });
    }
    console.error('Update router error');
    return NextResponse.json({ error: 'Failed to update router' }, { status: 500 });
  }
}

// DELETE - Remove router
export async function DELETE(request: NextRequest) {
  const authCheck = await requirePermission('routers.manage');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;
  const operatorScope = await resolveSessionOperatorScope(session);
  if (operatorScope.isDenied) {
    return NextResponse.json({ error: 'ليس لديك صلاحية حذف الراوترات.' }, { status: 403 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Router ID is required' }, { status: 400 });
    }
    if (!canAccessRouter(operatorScope, id)) {
      return NextResponse.json({ error: 'ليس لديك صلاحية حذف هذا الراوتر.' }, { status: 403 });
    }

    const router = await prisma.router.findUnique({
      where: { id },
      select: { id: true, name: true, ipAddress: true },
    });

    if (!router) {
      return NextResponse.json({ error: 'Router not found' }, { status: 404 });
    }

    // The historical FK sets routerId to NULL on deletion, which would
    // silently turn restricted stock into vouchers valid on every NAS.
    const removed=await prisma.$transaction(async tx=>{
      const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM nas WHERE id=${id} FOR UPDATE`;
      if (locked.length!==1 || await tx.hotspotVoucher.findFirst({where:{routerId:id},select:{id:true}}) ||
          await tx.pppoeUser.findFirst({where:{routerId:id},select:{id:true}})) return false;
      await tx.router.delete({where:{id}});
      return true;
    },{isolationLevel:'Serializable'});
    if(!removed)return NextResponse.json({error:'راجع ارتباط الكروت والمشتركين قبل حذف الراوتر. يمكنك إيقافه مع حفظ نطاقهم.'},{status:409});

    const radiusWarning = await applyNasChanges();

    // Log activity
    try {
      await logActivity({
        userId: authCheck.userId,
        username: (session?.user as any)?.username || 'Admin',
        userRole: (session?.user as any)?.role,
        action: 'DELETE_ROUTER',
        description: `Deleted router: ${router.name}`,
        module: 'network',
        status: radiusWarning ? 'warning' : 'success',
        request,
        metadata: {
          routerId: router.id,
          routerName: router.name,
          ipAddress: router.ipAddress,
        },
      });
    } catch {
      console.error('Activity log error');
    }

    await invalidateKey(CACHE_KEYS.routers);
    return NextResponse.json({ success: !radiusWarning, radiusWarning, message: radiusWarning || 'Router deleted successfully' });
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2003') {
      return NextResponse.json({ error: 'للراوتر أجهزة أو صحون ستارلينك أو سجلات مرتبطة. راجع الارتباطات قبل حذفه.' }, { status: 409 });
    }
    console.error('Delete router error');
    return NextResponse.json({ error: 'Failed to delete router' }, { status: 500 });
  }
}
