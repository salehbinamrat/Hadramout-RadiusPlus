import { agentRepository } from '@/server/db/repositories/agent.repository';
import { NextRequest, NextResponse } from 'next/server';
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service';
import { parseAdenMonthRange, ADEN_TIMEZONE } from '@/server/finance/aden-period';
import { formatInTimeZone } from 'date-fns-tz';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter, intersectRouterScope } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';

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

    const agents = await prisma.agent.findMany({
      where: routerScope.where as Record<string, unknown>,
      include: {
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
        by:['agentId'], where:{ ...base, status:{not:'WAITING'}, firstLoginAt:{gte:month.startUtc,lt:month.endExclusiveUtc} },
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

    return NextResponse.json({ agents: agentsWithStats });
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
    const { name, phone, email, address, routerId } = body;

    if (!name || !phone) {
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

    const existing = await prisma.agent.findUnique({
      where: { phone },
    });

    if (existing) {
      return NextResponse.json(
        { error: 'رقم الهاتف مسجل لوكيل آخر بالفعل.' },
        { status: 400 },
      );
    }

    const agent = await prisma.agent.create({
      data: {
        id: crypto.randomUUID(),
        name,
        phone,
        email: email || null,
        address: address || null,
        routerId: routerId || null,
      },
    });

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
    } catch (waError) {
      console.error('[Agent] Failed to send WhatsApp:', waError);
    }

    return NextResponse.json({ agent }, { status: 201 });
  } catch (error) {
    console.error('Create agent error:', error);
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
    const { id, name, phone, email, address, isActive, routerId } = body;

    if (!id) {
      return NextResponse.json({ error: 'معرف الوكيل مطلوب.' }, { status: 400 });
    }

    const existing = await prisma.agent.findUnique({
      where: { id },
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

    if (phone && phone !== existing.phone) {
      const phoneExists = await prisma.agent.findUnique({
        where: { phone },
      });

      if (phoneExists) {
        return NextResponse.json(
          { error: 'رقم الهاتف مسجل لوكيل آخر بالفعل.' },
          { status: 400 },
        );
      }
    }

    const revoke = isActive === false ||
      (routerId !== undefined && (routerId || null) !== existing.routerId) ||
      (phone && phone !== existing.phone);
    const agent = await prisma.agent.update({
      where: { id, routerId: existing.routerId, sessionVersion: existing.sessionVersion },
      data: {
        ...(revoke && { sessionVersion: { increment: 1 } }),
        ...(name && { name }),
        ...(phone && { phone }),
        ...(email !== undefined && { email: email || null }),
        ...(address !== undefined && { address: address || null }),
        ...(isActive !== undefined && { isActive }),
        ...(routerId !== undefined && { routerId: routerId || null }),
      },
    });

    return NextResponse.json({ agent });
  } catch (error) {
    console.error('Update agent error:', error);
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
