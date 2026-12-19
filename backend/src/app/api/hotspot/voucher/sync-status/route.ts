import { NextResponse } from 'next/server'
import { requireAnyPermission } from '@/server/middleware/api-auth'
import { runVoucherStatusSync } from '@/server/cron/voucher-minute'

export const dynamic = 'force-dynamic'

/**
 * POST /api/hotspot/voucher/sync-status
 * Uses the same RADIUS accounting recovery and lease as the scheduled jobs.
 * Can be called manually (cron job calls the service in-process instead).
 */
export async function POST() {
  const authCheck = await requireAnyPermission(['vouchers.generate', 'hotspot.manage'])
  if (!authCheck.authorized) return authCheck.response
  try {
    const result = await runVoucherStatusSync()
    if (!result) return NextResponse.json({ success: false, error: 'مزامنة الكروت قيد التنفيذ' }, { status: 409 })
    const { mikrotik: mtResult, radius: radiusResult } = result

    const totalUpdated = mtResult.results.reduce((sum, r) => sum + r.updated, 0)
    const totalErrors = mtResult.results.reduce((sum, r) => sum + r.errors.length, 0) + radiusResult.errors.length

    return NextResponse.json({
      success: totalErrors === 0,
      ...(totalErrors ? { error: 'تعذّر إكمال مزامنة بعض الكروت' } : {}),
      message: `Synced ${mtResult.totalRouters} router(s), updated ${totalUpdated} MT + ${radiusResult.activated} RADIUS voucher(s)${totalErrors > 0 ? `, ${totalErrors} error(s)` : ''}`,
      totalRouters: mtResult.totalRouters,
      totalUpdated,
      radiusActivated: radiusResult.activated,
      radiusExpired: radiusResult.expired,
      results: mtResult.results.map(r => ({
        routerId: r.routerId,
        routerName: r.routerName,
        updated: r.updated,
        errors: r.errors,
      })),
    }, { status: totalErrors ? 500 : 200 })
  } catch (error) {
    console.error('Sync voucher status error:', error instanceof Error ? error.name : 'Error')
    return NextResponse.json(
      { success: false, error: 'تعذرت مزامنة حالة الكروت' },
      { status: 500 },
    )
  }
}
