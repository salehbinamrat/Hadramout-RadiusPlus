import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope'
import { intersectRouterScope } from '@/server/auth/tenant-scope'
import { prisma } from '@/server/db/client'
import { deleteVoucherSelection } from '@/server/services/voucher-deletion'
import { workloadGuard } from '@/server/runtime/workload-guard'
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

    const ids = (await request.json().catch(() => null))?.ids

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { error: 'معرفات الكروت مطلوبة.' },
        { status: 400 }
      )
    }

    if (ids.length > 2000 || ids.some(id => typeof id !== 'string' || !id.trim())) {
      return NextResponse.json({ error: 'اختر حتى 2000 كرت بمعرّفات صالحة.' }, { status: 400 })
    }
    const cleanIds = [...new Set<string>(ids.map(id => id.trim()))]
    const lease = workloadGuard.acquire('voucher_bulk', operatorScope.userId)
    if (!lease.acquired) return NextResponse.json({ error: lease.messageAr }, {
      status: 429, headers: { 'Retry-After': String(lease.retryAfterSeconds ?? 5) },
    })
    let vouchers
    try {
      vouchers = await deleteVoucherSelection(prisma, {
        id: { in: cleanIds }, ...scopeCheck.where,
      }, cleanIds.length)
    } finally {
      lease.release?.()
    }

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

    return NextResponse.json({
      success: true,
      partialSuccess: false,
      count: vouchers.length,
      radiusCleanupSucceeded: vouchers.length,
      radiusCleanupFailed: [],
    })
  } catch (error) {
    const err = error as { code?: string; message?: string }
    if (err.code === 'PROTECTED' || err.code === 'CONFLICT' || err.code === 'P2034') {
      return NextResponse.json({ success: false, partialSuccess: false, count: 0, radiusCleanupFailed: [],
        error: err.code === 'PROTECTED' ? err.message : 'تغيّر نطاق الكروت. راجع القائمة ثم أعد المحاولة.' }, { status: 409 })
    }
    console.error('Bulk delete vouchers error:', err.code)
    return NextResponse.json(
      { error: 'تعذر حذف الكروت المحددة.' },
      { status: 500 }
    )
  }
}
