import 'server-only'
import { prisma } from '@/server/db/client'

export interface VoucherSyncResult {
  success: boolean
  routerId: string
  routerName: string
  voucherCode: string
  message: string
}

export interface BatchVoucherSyncResult {
  total: number
  success: number
  failed: number
  results: VoucherSyncResult[]
}

export interface VoucherStatusSyncResult {
  routerId: string
  routerName: string
  updated: number
  errors: string[]
}

/**
 * Get all active routers with MikroTik API credentials.
 * Enumerates explicit local routers only.
 */
async function getLocalRouters() {
  const routers = await prisma.router.findMany({
    where: {
      isActive: true,
      authMode: 'local',
      username: { not: null },
      password: { not: null },
    },
    select: {
      id: true,
      name: true,
      nasname: true,
      ipAddress: true,
      username: true,
      password: true,
      port: true,
      authMode: true,
      isActive: true,
    },
  })
  return routers.filter(r => (r.ipAddress || r.nasname) && r.username && r.password)
}

export async function syncVoucherToMikrotik(
  routerId: string,
  voucherId: string,
): Promise<VoucherSyncResult> {
  // Every hotspotVoucher record is created in the central RADIUS store, including router-scoped vouchers.
  void voucherId;
  return { success: false, routerId, routerName: 'RADIUS', voucherCode: '', message: 'Central RADIUS vouchers cannot be copied to local MikroTik users' }
}

export async function syncVoucherToAssignedRouter(voucherId: string): Promise<BatchVoucherSyncResult> {
  const voucher = await prisma.hotspotVoucher.findUnique({
    where: { id: voucherId },
    select: { routerId: true },
  })

  if (!voucher) {
    return { total: 0, success: 0, failed: 0, results: [] }
  }

  // If voucher has a specific router, sync to that router only
  if (voucher.routerId) {
    const result = await syncVoucherToMikrotik(voucher.routerId, voucherId)
    return {
      total: 1,
      success: result.success ? 1 : 0,
      failed: result.success ? 0 : 1,
      results: [result],
    }
  }

  // Central P0 Policy: Unassigned vouchers belong to central RADIUS — NEVER fan out to local routers
  console.log(`[HOTSPOT_VOUCHER_GUARD] Voucher ${voucherId} has no local routerId; managed centrally by FreeRADIUS (skipping MikroTik local sync).`)
  return {
    total: 0,
    success: 0,
    failed: 0,
    results: [],
  }
}

/**
 * Legacy interface: central vouchers are not eligible for local sync.
 */
export async function syncBatchVouchersToMikrotik(batchCode: string): Promise<BatchVoucherSyncResult> {
  const vouchers = await prisma.hotspotVoucher.findMany({
    where: { batchCode },
    select: { id: true, routerId: true },
  })

  const results: VoucherSyncResult[] = []

  for (const voucher of vouchers) {
    const result = await syncVoucherToAssignedRouter(voucher.id)
    results.push(...result.results)
  }

  return {
    total: results.length,
    success: results.filter(r => r.success).length,
    failed: results.filter(r => !r.success).length,
    results,
  }
}

/**
 * Legacy interface: refuses local removal without ownership proof.
 */
export async function removeVoucherFromMikrotik(
  routerId: string,
  voucherCode: string,
): Promise<VoucherSyncResult> {
  // A username alone does not prove ownership of a local account. Never delete personal users.
  return { success: false, routerId, routerName: 'RADIUS', voucherCode, message: 'Local removal blocked: central voucher ownership does not authorize local deletion' }
}

export async function removeVoucherFromAllMikrotik(voucherCode: string, routerId?: string | null): Promise<BatchVoucherSyncResult> {
  if (!routerId) {
    // Central P0 Policy: Never mutate /ip/hotspot/user across routers for unassigned/RADIUS vouchers
    return { total: 0, success: 0, failed: 0, results: [] }
  }
  const result = await removeVoucherFromMikrotik(routerId, voucherCode)
  return {
    total: 1,
    success: result.success ? 1 : 0,
    failed: result.success ? 0 : 1,
    results: [result],
  }
}

/**
 * Remove multiple vouchers from a MikroTik router in a single connection.
 * Much more efficient than calling removeVoucherFromMikrotik for each voucher.
 */
export async function removeBatchVouchersFromMikrotik(
  routerId: string,
  voucherCodes: string[],
): Promise<BatchVoucherSyncResult> {
  const results = await Promise.all(voucherCodes.map(code => removeVoucherFromMikrotik(routerId, code)))
  return { total: results.length, success: 0, failed: results.length, results }
}

export async function fetchVoucherStatusFromMikrotik(routerId: string): Promise<VoucherStatusSyncResult> {
  // Local users/schedulers cannot determine the state of a central RADIUS voucher.
  return { routerId, routerName: 'RADIUS', updated: 0, errors: [] }
}

export async function fetchAllVoucherStatusesFromMikrotik(): Promise<{
  totalRouters: number
  results: VoucherStatusSyncResult[]
}> {
  // Central status is obtained only from RADIUS. No local router probes are needed.
  return { totalRouters: 0, results: [] }
}

/**
 * Cleanup orphaned MikroTik hotspot users.
 * Disabled until ownership can be proven independently.
 * Optionally filter by profile name.
 */
export async function cleanupOrphanedMikrotikUsers(
  routerId: string,
  options?: { profileName?: string; dryRun?: boolean },
): Promise<{
  routerId: string
  routerName: string
  totalUsers: number
  orphanedCount: number
  removedCount: number
  errors: string[]
  dryRun: boolean
}> {
  void options;
  return { routerId, routerName: 'RADIUS', totalUsers: 0, orphanedCount: 0, removedCount: 0,
    errors: ['Local orphan cleanup disabled: ownership of legacy accounts is not verified'], dryRun: true }
}

export async function cleanupAllOrphanedMikrotikUsers(
  options?: { profileName?: string; dryRun?: boolean },
): Promise<{
  totalRouters: number
  results: Array<{
    routerId: string
    routerName: string
    totalUsers: number
    orphanedCount: number
    removedCount: number
    errors: string[]
    dryRun: boolean
  }>
}> {
  const routers = await getLocalRouters()
  const results = []

  for (const router of routers) {
    const result = await cleanupOrphanedMikrotikUsers(router.id, options)
    results.push(result)
    await new Promise(resolve => setTimeout(resolve, 1000))
  }

  return { totalRouters: routers.length, results }
}
