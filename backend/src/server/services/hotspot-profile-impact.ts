import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'

export async function profileImpact(tx: Prisma.TransactionClient, profileId: string) {
  const profile = await tx.hotspotProfile.findUnique({
    where: { id: profileId }, select: { name: true, updatedAt: true, speed: true, sellingPrice: true },
  })
  if (!profile) return null
  const counts = await tx.hotspotVoucher.groupBy({
    by: ['status'], where: { profileId }, _count: { _all: true },
  })
  const orders = await tx.voucherOrder.count({where:{profileId}})
  const paused = await tx.hotspotVoucher.count({where:{profileId,pausedAt:{not:null}}})
  const routers = await tx.router.findMany({
    where:{isActive:true,authMode:'local'}, orderBy:{id:'asc'}, select:{id:true},
  })
  const quantity = (status: string) => counts.find(x => x.status === status)?._count._all ?? 0
  const details = {
    ...profile, orders, paused, local: routers.length,
    total: counts.reduce((n,row) => n + row._count._all, 0),
    active: quantity('ACTIVE'), waiting: quantity('WAITING'), sold: quantity('SOLD'), expired: quantity('EXPIRED'),
  }
  const snapshot = createHash('sha256').update(JSON.stringify([profileId, details, routers])).digest('hex')
  return { ...details, snapshot }
}

export const staleImpact = 'تغيّرت الباقة أو أعداد الكروت أو الطلبات أو الراوترات. حدّث القائمة وأعد المعاينة.'
