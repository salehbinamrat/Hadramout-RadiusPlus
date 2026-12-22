import { hashAgentPassword, loginSettings } from '@/server/auth/agent-login';
import { yemenMobile, yemenPhoneVariants } from '@/lib/yemen-phone';
import { allowedProfiles, validateProfiles, distributionFields, InvalidAssignment, validateAssignment } from '@/server/auth/agent-distribution';
import { agentRepository } from '@/server/db/repositories/agent.repository';
import { detachAgentDevices } from '@/server/auth/agent-devices';
import { NextRequest, NextResponse } from 'next/server';
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service';
import { parseAdenMonthRange, ADEN_TIMEZONE } from '@/server/finance/aden-period';
import { formatInTimeZone } from 'date-fns-tz';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter, intersectRouterScope } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';

const passwordError = () => NextResponse.json({
  error: 'عيّن كلمة مرور للموزع من 12 حرفًا على الأقل وبحد أقصى 72 بايت، وتحقق من خيار رمز واتساب.',
}, { status: 422 });
const phoneError = () => NextResponse.json(
  { error: 'أدخل رقم واتساب يمنيًا صحيحًا للموزع، مثل ‎+9677XXXXXXXX.' }, { status: 422 },
);
const duplicatePhone = () => NextResponse.json(
  { error: 'رقم الهاتف مسجل لموزع آخر بالفعل.' }, { status: 409 },
);

// GET - List agents within the operator's authorized router scope
export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('hotspot.view');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية عرض الوكلاء.' }, { status: 403 });
    }

    const requestedRouterId = new URL(request.url).searchParams.get('routerId');
    const routerScope = intersectRouterScope(operatorScope, requestedRouterId, 'routerId');
    if (!routerScope.allowed) {
      return NextResponse.json({ error: 'ليس لديك صلاحية عرض وكلاء هذه الشبكة.' }, { status: 403 });
    }

    // Assignment/filter menus do not consume account balances or sales aggregates.
    if (new URL(request.url).searchParams.get('view') === 'picker') {
      const choices = await prisma.agent.findMany({
        where: routerScope.where,
        select: {
          id: true, name: true, phone: true, isActive: true, routerId: true,
          allowedProfileIds: true, router: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      return NextResponse.json({
        agents: choices.map(a => ({ ...a, allowedProfileIds: allowedProfiles(a.allowedProfileIds) })),
      }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    const agents = await prisma.agent.findMany({
      where: routerScope.where as Record<string, unknown>,
      include: {
        credential: { select: { requireOtp: true } },
        router: {
          select: {
            id: true,
            name: true,
            nasname: true,
            shortname: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const month = parseAdenMonthRange(null);
    if (!month.valid) throw new Error(month.error);
    const base = { ...routerScope.where, agentId: { in: agents.map(a=>a.id) } };
    const [groups, monthly] = await Promise.all([
      prisma.hotspotVoucher.groupBy({
        by:['agentId','status'], where: base, _count:{ _all:true,snapshotResellerFee:true }, _sum:{snapshotResellerFee:true},
      }),
      prisma.hotspotVoucher.groupBy({
        by:['agentId'], where:{ ...base, status:{not:'WAITING'}, OR:[{soldAt:{gte:month.startUtc,lt:month.endExclusiveUtc}},{soldAt:null,firstLoginAt:{gte:month.startUtc,lt:month.endExclusiveUtc}}] },
        _count:{ _all:true,snapshotResellerFee:true }, _sum:{snapshotResellerFee:true},
      }),
    ]);
    const monthlyMap = new Map(monthly.map(g=>[g.agentId,g]));
    const totals = new Map<string,{generated:number;waiting:number;total:number;missing:number}>();
    for (const row of groups) {
      if (!row.agentId) continue;
      const stats = totals.get(row.agentId) ?? {generated:0,waiting:0,total:0,missing:0};
      stats.generated += row._count._all;
      if (row.status === 'WAITING') stats.waiting += row._count._all;
      else {
        stats.total += row._sum.snapshotResellerFee ?? 0;
        stats.missing += row._count._all - row._count.snapshotResellerFee;
      }
      totals.set(row.agentId,stats);
    }
    const agentsWithStats = agents.map((agent) => {
      const curr = monthlyMap.get(agent.id);
      const all = totals.get(agent.id);
      const currentMonthCommission = curr?._sum.snapshotResellerFee ?? 0;
      const currentMonthCount = curr?._count._all ?? 0;
      const totalCommission = all?.total ?? 0;
      const voucherStock = all?.waiting ?? 0;
      const totalCount = (all?.generated ?? 0)-voucherStock;
      return {
        id: agent.id,
        name: agent.name,
        phone: agent.phone,
        email: agent.email,
        address: agent.address,
        isActive: agent.isActive,
        hasPassword: !!agent.credential, requireOtp: agent.credential?.requireOtp ?? true,
        allowedProfileIds:allowedProfiles(agent.allowedProfileIds), printContact:agent.printContact,
        parentAgentId: agent.parentAgentId, canIssue: agent.canIssue, canPrint: agent.canPrint, canSell: agent.canSell,
        dailyIssueLimit: agent.dailyIssueLimit, monthlyIssueLimit: agent.monthlyIssueLimit,
        creditLimit: agent.creditLimit, creditUsed: agent.creditUsed,
        accrualPoint:agent.accrualPoint,creditReserved:agent.creditReserved,balanceReserved:agent.balanceReserved,
        parentShareBps: agent.parentShareBps,
        balance: agent.balance,
        minBalance: agent.minBalance,
        router: agent.router,
        routerId: agent.routerId,
        createdAt: agent.createdAt,
        updatedAt: agent.updatedAt,
        lastLogin: agent.lastLogin,
        voucherStock,
        stats: {
          currentMonth: {
            total: currentMonthCommission,
            count: currentMonthCount, unestablishedCount: currentMonthCount - (curr?._count.snapshotResellerFee ?? 0),
          },
          allTime: {
            total: totalCommission,
            count: totalCount, unestablishedCount: all?.missing ?? 0,
          },
          generated: all?.generated ?? 0,
          waiting: voucherStock,
        },
      };
    });

    return NextResponse.json({ agents: agentsWithStats }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Get agents error:', error);
    return NextResponse.json({ error: 'حدث خطأ داخلي في الخادم.' }, { status: 500 });
  }
}

// POST - Create new agent
export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية إضافة وكلاء.' }, { status: 403 });
    }

    const body = await request.json();
    const policy = distributionFields.safeParse(body);
    if (!policy.success) return NextResponse.json({error:'إعدادات الحساب غير صالحة.'},{status:422});
    const { name, email, address, routerId } = body;
    const phone = yemenMobile(body.phone);
    if (!phone) return phoneError();

    if (!name) {
      return NextResponse.json(
        { error: 'اسم الوكيل ورقم الهاتف مطلوبان.' },
        { status: 400 },
      );
    }

    if (!operatorScope.isGlobal) {
      if (!routerId || !canAccessRouter(operatorScope, String(routerId))) {
        return NextResponse.json(
          { error: 'يجب تحديد شبكة مصرح لك بإدارتها عند إضافة وكيل جديد.' },
          { status: 403 },
        );
      }
    }

    // Compare common legacy formats, then rely on the unique canonical value for concurrent writes.
    const existing = await prisma.agent.findFirst({
      where: { phone: { in: yemenPhoneVariants(body.phone) } }, select: { id: true },
    });
    if (existing) return duplicatePhone();

    const login = loginSettings.safeParse(body);
    if (!login.success || !login.data.password) return passwordError();
    const passwordHash = await hashAgentPassword(login.data.password);
    const requireOtp = login.data.requireOtp ?? true;
    const agent = await prisma.$transaction(async tx => {
      const id = crypto.randomUUID();
      await validateProfiles(tx,policy.data.allowedProfileIds);
      await validateAssignment(tx, id, routerId || null, policy.data.parentAgentId ?? null, false);
      const created = await tx.agent.create({ data: {
        id, name, phone, email: email || null, address: address || null,
        routerId: routerId || null, ...policy.data,
        credential: { create: { passwordHash, requireOtp } },
      } });
      await tx.activityLog.create({data:{
        userId: operatorScope.userId, username: operatorScope.username, module:'agent',
        action:'AGENT_POLICY', description:'إنشاء حساب توزيع',
        metadata: JSON.stringify({agentId:id, routerId:created.routerId, passwordSet:true, requireOtp, ...policy.data}),
      }});
      return created;
    }, {isolationLevel:'Serializable'});

    if (requireOtp) {
      try {
        const company = await prisma.company.findFirst();
        const baseUrl = company?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
        const agentPortalUrl = `${baseUrl}/agent`;
        const companyName = company?.name || 'حضرموت رايدوس';
        const companyPhone = company?.phone || '';

        const message =
          `🎉 *مرحباً بانضمامك كوكيل مبيعات!*\n\n` +
          `أهلاً *${name}*،\n\n` +
          `تم تسجيلك كوكيل معتمد في ${companyName}. ` +
          `يمكنك الآن إصدار وبيع كروت الإنترنت ومتابعة مبيعاتك وعمولاتك مباشرة.\n\n` +
          `━━━━━━━━━━━━━━━━━━\n\n` +
          `📱 *رابط بوابة الوكلاء:*\n` +
          `${agentPortalUrl}\n\n` +
          `🔐 *بيانات الدخول:*\n` +
          `رقم الهاتف: *${phone}*\n\n` +
          (companyPhone ? `📞 للدعم الفني: ${companyPhone}\n\n` : '') +
          `نتمنى لك مبيعات موفقة!\n${companyName}`;

        await WhatsAppService.sendMessage({
          phone,
          message,
        });
      } catch {
        console.error('[Agent] Failed to send WhatsApp');
      }
    }

    return NextResponse.json({ agent }, { status: 201 });
  } catch (error) {
    if (error instanceof InvalidAssignment) return NextResponse.json({error:error.message},{status:409});
    if ((error as { code?: string })?.code === 'P2002') return duplicatePhone();
    console.error('تعذر حفظ حساب التوزيع');
    return NextResponse.json({ error: 'حدث خطأ داخلي في الخادم.' }, { status: 500 });
  }
}

// PUT - Update agent
export async function PUT(request: NextRequest) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية تعديل الوكلاء.' }, { status: 403 });
    }

    const body = await request.json();
    const policy = distributionFields.safeParse(body);
    if (!policy.success) return NextResponse.json({error:'إعدادات الحساب غير صالحة.'},{status:422});
    const { id, name, email, address, isActive, routerId } = body;

    if (!id) {
      return NextResponse.json({ error: 'معرف الوكيل مطلوب.' }, { status: 400 });
    }

    const existing = await prisma.agent.findUnique({
      where: { id }, include: { credential: { select: { requireOtp: true } } },
    });

    if (!existing) {
      return NextResponse.json({ error: 'الوكيل غير موجود.' }, { status: 404 });
    }

    if (!canAccessRouter(operatorScope, existing.routerId)) {
      return NextResponse.json(
        { error: 'ليس لديك صلاحية تعديل وكيل ينتمي إلى شبكة أخرى.' },
        { status: 403 },
      );
    }

    if (routerId !== undefined && !operatorScope.isGlobal) {
      if (!routerId || !canAccessRouter(operatorScope, String(routerId))) {
        return NextResponse.json(
          { error: 'ليس لديك صلاحية نقل الوكيل إلى هذه الشبكة.' },
          { status: 403 },
        );
      }
    }

    // Status-only updates must still work for accounts with historical non-mobile phone values.
    const phone = body.phone === undefined ? undefined : yemenMobile(body.phone);
    if (phone === null && body.phone !== existing.phone) return phoneError();
    if (phone && phone !== existing.phone) {
      const conflict = await prisma.agent.findFirst({
        where: { id: { not: id }, phone: { in: yemenPhoneVariants(body.phone) } }, select: { id: true },
      });
      if (conflict) return duplicatePhone();
    }

    const login = loginSettings.safeParse(body);
    if (!login.success || (!existing.credential && login.data.requireOtp !== undefined && !login.data.password)) {
      return passwordError();
    }
    const passwordHash = login.data.password ? await hashAgentPassword(login.data.password) : undefined;
    const requireOtp = login.data.requireOtp ?? existing.credential?.requireOtp ?? true;
    const otpChanged = !!existing.credential && requireOtp !== existing.credential.requireOtp;
    const nextRouter = routerId === undefined ? existing.routerId : routerId || null;
    const parentId = policy.data.parentAgentId === undefined ? existing.parentAgentId : policy.data.parentAgentId;
    const moving = parentId !== existing.parentAgentId || nextRouter !== existing.routerId;
    const revoke = !!passwordHash || otpChanged || moving || isActive === false ||
      (routerId !== undefined && (routerId || null) !== existing.routerId) ||
      (phone && phone !== existing.phone);
    const agent = await prisma.$transaction(async tx => {
      const locked = await tx.agent.findUniqueOrThrow({where:{id}});
      if ((moving && (locked.creditUsed || locked.creditReserved || locked.balanceReserved)) ||
          (policy.data.creditLimit ?? locked.creditLimit) < locked.creditUsed + locked.creditReserved) {
        throw new InvalidAssignment('راجع المديونية والحجوزات قبل نقل الحساب أو خفض حد الائتمان.');
      }
      await validateProfiles(tx,policy.data.allowedProfileIds);
      if (moving) await validateAssignment(tx, existing.id, nextRouter, parentId, true);
      const updated = await tx.agent.update({
        where: { id, routerId: existing.routerId, sessionVersion: existing.sessionVersion },
        data: {
          ...policy.data,
          ...(revoke && { sessionVersion: { increment: 1 } }),
          ...(name && { name }), ...(phone && { phone }),
          ...(email !== undefined && { email: email || null }),
          ...(address !== undefined && { address: address || null }),
          ...(isActive !== undefined && { isActive }),
          ...(routerId !== undefined && { routerId: nextRouter }),
        },
      });
      if (passwordHash) {
        await tx.agentLoginCredential.upsert({
          where: { agentId: id }, create: { agentId: id, passwordHash, requireOtp },
          update: { passwordHash, requireOtp },
        });
      } else if (otpChanged) {
        await tx.agentLoginCredential.update({ where: { agentId: id }, data: { requireOtp } });
      }
      if (isActive === false) {
        const children = await tx.agent.findMany({where:{parentAgentId:id},select:{id:true}});
        await tx.agent.updateMany({
          where:{parentAgentId:{in:[id,...children.map(child=>child.id)]}},
          data:{sessionVersion:{increment:1}},
        });
      }
      if (revoke) await detachAgentDevices(tx, existing.id, isActive === false);
      await tx.activityLog.create({data:{
        userId:operatorScope.userId, username:operatorScope.username, module:'agent',
        action:'AGENT_POLICY', description:'تعديل حساب توزيع',
        metadata:JSON.stringify({agentId:id, previousParent:existing.parentAgentId, parentAgentId:parentId,
          routerId:nextRouter, isActive:updated.isActive, passwordChanged:!!passwordHash, otpChanged, requireOtp, ...policy.data}),
      }});
      return updated;
    }, {isolationLevel:'Serializable'});

    return NextResponse.json({ agent });
  } catch (error) {
    if (error instanceof InvalidAssignment) return NextResponse.json({error:error.message},{status:409});
    if ((error as { code?: string })?.code === 'P2002') return duplicatePhone();
    console.error('تعذر حفظ حساب التوزيع');
    return NextResponse.json({ error: 'حدث خطأ داخلي في الخادم.' }, { status: 500 });
  }
}

// DELETE - Remove agent
export async function DELETE(request: NextRequest) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية حذف الوكلاء.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'معرف الوكيل مطلوب.' }, { status: 400 });
    }

    const existing = await prisma.agent.findUnique({
      where: { id },
      select: { id: true, routerId: true },
    });

    if (!existing) {
      return NextResponse.json({ error: 'الوكيل غير موجود.' }, { status: 404 });
    }

    if (!canAccessRouter(operatorScope, existing.routerId)) {
      return NextResponse.json(
        { error: 'ليس لديك صلاحية حذف وكيل ينتمي إلى شبكة أخرى.' },
        { status: 403 },
      );
    }

    const result = await agentRepository.deleteUnused(existing.id, existing.routerId);
    if (result.count !== 1) {
      return NextResponse.json({
        error: 'تعذّر حذف الوكيل. راجع التخصيص والرصيد والكروت والسجلات المالية أو أوقف الحساب.',
      }, { status: 409 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete agent error:', error);
    return NextResponse.json({ error: 'حدث خطأ داخلي في الخادم.' }, { status: 500 });
  }
}
