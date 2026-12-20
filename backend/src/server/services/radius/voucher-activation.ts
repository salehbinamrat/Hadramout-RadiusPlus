import type { PrismaClient } from '@prisma/client';
import { voucherCalendarDeadlineMs } from '@/lib/voucher-calendar-validity';

/** The post-auth hook and the accounting synchronizer compete for one claim.
 * Only the winner writes the first-use timestamps and ledger entries. */
export async function activateVoucher(db: PrismaClient, code: string, login: Date, now = login, expected?:{id:string;routerId:string|null}) {
  const v = await db.hotspotVoucher.findUnique({
    where: { code },
    include: { profile: { select: { name: true, validityUnit: true, validityValue: true, updatedAt: true } } },
  });
  if (!v) return expected?'changed':'other';
  if (v.pausedAt) return 'changed';
  if(expected&&(v.id!==expected.id||v.routerId!==expected.routerId))return 'changed';
  const condition = {
    id: v.id, pausedAt: null, routerId:v.routerId, status: v.status, updatedAt: v.updatedAt,
    profile: { updatedAt: v.profile.updatedAt },
  };
  if (v.status === 'EXPIRED') return 'expired';
  if (v.expiresAt && v.expiresAt <= now) {
    const expired = await db.hotspotVoucher.updateMany({ where: condition, data: { status: 'EXPIRED' } });
    return expired.count ? 'expired' : 'changed';
  }
  if (v.firstLoginAt) return 'active';
  const expiresAt = new Date(voucherCalendarDeadlineMs(
    login.getTime(), null, v.expiresAt?.getTime() ?? null, v.profile.validityValue, v.profile.validityUnit,
  ));
  const elapsed = expiresAt <= now;
  return db.$transaction(async tx => {
    const claimed = await tx.hotspotVoucher.updateMany({
      where: { ...condition, firstLoginAt: null },
      data: { status: elapsed ? 'EXPIRED' : 'ACTIVE', firstLoginAt: login, expiresAt },
    });
    if (claimed.count !== 1) {
      const current = await tx.hotspotVoucher.findUnique({ where: { id: v.id }, select: { pausedAt:true,routerId:true,firstLoginAt: true, status: true } });
      if(current?.pausedAt || current?.routerId!==v.routerId)return 'changed';
      return current?.status === 'EXPIRED' ? 'expired' : current?.firstLoginAt ? 'active' : 'changed';
    }
    if (v.settlementPoint && !v.settledAt) {
      const {accrueVoucher} = await import('../../finance/agent-accrual');
      await accrueVoucher(tx,v,'ACTIVATION',login);
      if (v.soldAt && v.settlementPoint==='ACTIVATION' && v.snapshotResellerFee) {
        await tx.transaction.create({data:{
          id:'cash-'+v.id+'-EXPENSE',reference:'cash-'+v.id,type:'EXPENSE',categoryId:'cat-expense-komisi',
          amount:v.snapshotResellerFee,description:'عمولة عند تفعيل كرت مباع',date:login,
        }});
      }
    }
    if (!v.orderId && !v.soldAt) {
      const entries = [
        { type: 'INCOME' as const, categoryId: 'cat-income-hotspot', amount: v.snapshotSellingPrice,
          reference: 'VOUCHER-' + code, description: 'بيع كرت ' + v.profile.name },
        { type: 'EXPENSE' as const, categoryId: 'cat-expense-komisi',
          amount: v.agentId && v.snapshotResellerFee ? v.snapshotResellerFee : null,
          reference: 'COMMISSION-' + code, description: 'عمولة بيع كرت ' + v.profile.name },
      ];
      for (const entry of entries) {
        if (entry.amount === null) continue;
        const booked = await tx.transaction.findFirst({ where: { reference: entry.reference }, select: { id: true } });
        if (!booked) await tx.transaction.create({
          data: { ...entry, id: crypto.randomUUID(), amount: entry.amount, date: login },
        });
      }
    }
    return elapsed ? 'expired' : 'activated';
  });
}
