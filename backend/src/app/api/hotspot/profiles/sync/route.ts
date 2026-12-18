import { NextResponse } from 'next/server'
import { syncProfileToRadius, syncExistingHotspotVoucherRates } from '@/server/services/radius/hotspot-sync.service'
import { prisma } from '@/server/db/client'
import { requirePermission } from '@/server/middleware/api-auth'
import { syncHotspotProfileToAllLocalRouters, syncAllHotspotProfilesToLocalRouters } from '@/server/services/mikrotik/hotspot-profile.service'

export const dynamic = 'force-dynamic'

// POST /api/hotspot/profiles/sync
// Body: { profileId?: string } — if profileId is provided, sync that profile only.
// If no profileId, sync ALL active profiles to all local routers.
export async function POST(request: Request) {
  try {
    const authCheck = await requirePermission('hotspot.manage')
    if (!authCheck.authorized) return authCheck.response

    const body = await request.json().catch(() => ({}))
    const { profileId } = body

    if (profileId) {
      const radius = await syncProfileToRadius(profileId)
      const voucherGroupsUpdated = await syncExistingHotspotVoucherRates(profileId)
      const result = await syncHotspotProfileToAllLocalRouters(profileId)
      return NextResponse.json({
        success: result.failed === 0 && !radius.sharedGroup,
        message: `مزامنة ${result.success} من ${result.total} راوتر؛ فشل ${result.failed}؛ تحديث ${voucherGroupsUpdated} مجموعة كرت.${radius.sharedGroup ? ' مجموعة RADIUS مشتركة؛ تحقق من قيودها.' : ''}`,
        voucherGroupsUpdated,
        total: result.total,
        successCount: result.success,
        failedCount: result.failed,
        results: result.results,
      })
    }

    // Sync all profiles
    const profiles = await prisma.hotspotProfile.findMany({ where: { isActive: true }, select: { id: true } })
    let sharedGroups = 0
    let voucherGroupsUpdated = 0
    for (const profile of profiles) {
      if ((await syncProfileToRadius(profile.id)).sharedGroup) sharedGroups++
      voucherGroupsUpdated += await syncExistingHotspotVoucherRates(profile.id)
    }
    const result = await syncAllHotspotProfilesToLocalRouters()
    const failedCount = result.results.reduce((sum, row) => sum + row.syncResult.failed, 0)
    return NextResponse.json({
      success: failedCount === 0 && sharedGroups === 0,
      message: `مزامنة ${result.totalProfiles} باقة على ${result.totalRouters} راوتر؛ فشل ${failedCount}؛ تحديث ${voucherGroupsUpdated} مجموعة كرت.${sharedGroups ? ' توجد مجموعات RADIUS مشتركة تحتاج مراجعة.' : ''}`,
      failedCount,
      voucherGroupsUpdated,
      totalProfiles: result.totalProfiles,
      totalRouters: result.totalRouters,
      results: result.results,
    })
  } catch (error) {
    console.error('Sync hotspot profiles error:', error)
    return NextResponse.json(
      { error: 'Failed to sync profiles: ' + (error instanceof Error ? error.message : 'Unknown error') },
      { status: 500 },
    )
  }
}
