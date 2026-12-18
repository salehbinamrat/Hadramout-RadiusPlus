import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope'
import { intersectRouterScope } from '@/server/auth/tenant-scope'
import { prisma } from '@/server/db/client'
import { removeVoucherFromRadius } from '@/server/services/radius/hotspot-sync.service'
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service'

export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('vouchers.delete')
    if (!authCheck.authorized) return authCheck.response

    const operatorScope = await resolveSessionOperatorScope(authCheck.session)
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية حذف الكروت.' }, { status: 403 })
    }

    const scopeCheck = intersectRouterScope(operatorScope, null, 'routerId')
    if (!scopeCheck.allowed) {
      return NextResponse.json({ error: 'ليس لديك صلاحية حذف كروت هذه الشبكة.' }, { status: 403 })
    }

    const body = await request.json()
    const { ids } = body

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { error: 'معرفات الكروت مطلوبة.' },
        { status: 400 }
      )
    }

    const cleanIds = ids.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    if (cleanIds.length === 0) {
      return NextResponse.json({ error: 'معرفات الكروت غير صالحة.' }, { status: 400 })
    }

    const scopedWhere = {
      id: { in: cleanIds },
      ...(scopeCheck.where as Record<string, unknown>),
    }

    const vouchers = await prisma.hotspotVoucher.findMany({
      where: scopedWhere as any,
      select: { id: true, code: true, agentId: true, profile: { select: { name: true } } }
    })

    if (!operatorScope.isGlobal && vouchers.length === 0) {
      return NextResponse.json(
        { error: 'لا توجد كروت ضمن نطاق الشبكات المصرح لك بحذفها.' },
        { status: 403 }
      )
    }

    const authorizedIds = vouchers.map((v) => v.id)
    const result = await prisma.hotspotVoucher.deleteMany({
      where: {
        id: { in: authorizedIds },
        ...(scopeCheck.where as Record<string, unknown>),
      } as any,
    })

    // Notify agents whose vouchers were deleted
    const agentVouchers = vouchers.filter(v => v.agentId);
    const agentGrouped = agentVouchers.reduce<Record<string, { count: number; profileName: string }>>((acc, v) => {
      if (v.agentId) {
        if (!acc[v.agentId]) acc[v.agentId] = { count: 0, profileName: v.profile.name };
        acc[v.agentId].count++;
      }
      return acc;
    }, {});
    for (const [agentId, info] of Object.entries(agentGrouped)) {
      try {
        await createAgentNotificationAndPush(agentId, {
          type: 'voucher_deleted',
          title: 'تم حذف الكروت',
          message: `قامت الإدارة بحذف ${info.count} كرت من باقة ${info.profileName} من حسابك.`,
        });
      } catch (_) { /* non-critical */ }
    }

    const radiusCleanupFailed: Array<{ code: string; error: string }> = []
    for (const v of vouchers) {
      try {
        await removeVoucherFromRadius(v.code)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'RADIUS cleanup error'
        console.error(`Failed to remove ${v.code} from RADIUS:`, error)
        radiusCleanupFailed.push({ code: v.code, error: message })
      }
    }

    if (radiusCleanupFailed.length > 0) {
      return NextResponse.json(
        {
          success: false,
          partialSuccess: true,
          count: result.count,
          radiusCleanupSucceeded: vouchers.length - radiusCleanupFailed.length,
          radiusCleanupFailed,
          error: `تم حذف ${result.count} كرت من قاعدة البيانات، لكن تعذر تنظيف ${radiusCleanupFailed.length} كرت من RADIUS. يلزم إعادة التنظيف لضمان عدم بقاء بيانات مصادقة نشطة.`,
        },
        { status: 207 },
      )
    }

    return NextResponse.json({
      success: true,
      partialSuccess: false,
      count: result.count,
      radiusCleanupSucceeded: vouchers.length,
      radiusCleanupFailed: [],
    })
  } catch (error) {
    console.error('Bulk delete vouchers error:', error)
    return NextResponse.json(
      { error: 'تعذر حذف الكروت المحددة.' },
      { status: 500 }
    )
  }
}
