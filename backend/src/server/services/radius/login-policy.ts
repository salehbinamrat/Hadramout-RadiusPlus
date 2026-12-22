import { isIP } from 'node:net';
import type { PrismaClient } from '@prisma/client';
import { effectiveSubscriptionAccess, matchesNasOwner } from './access-policy.ts';

type LoginStore = Pick<PrismaClient, '$queryRaw' | 'invoice' | 'paymentPromise' | 'radusergroup'>;
type Flag = boolean | number | bigint;
type LoginRow = {
  nasId: string;
  isActive: Flag;
  authMode: string;
  voucherId: string | null;
  voucherRouter: string | null;
  granted?: string | null;
  userId: string | null;
  userRouter: string | null;
  status: string | null;
  expiredAt: Date | null;
  autoIsolationEnabled: Flag | null;
};
type Decision =
  | { kind: 'deny'; message: string }
  | { kind: 'subscriber' }
  | { kind: 'voucher'; voucher: { id: string; routerId: string | null } };

// MariaDB drivers can expose TINYINT(1) as a boolean or an integer.
function flag(value: Flag | null) {
  if (value === true || value === 1 || value === 1n) return true;
  if (value === false || value === 0 || value === 0n) return false;
  return null;
}
const denied = (message = 'تعذر إثبات صلاحية الحساب على هذا الراوتر'): Decision => ({
  kind: 'deny',
  message,
});

/** One fresh snapshot per hook. Both login names are unique in their own table.
 * Do not filter inactive NAS rows, or disambiguate a shared address by owner.
 * Do not fetch any passwords, NAS secrets or billing data for this lookup. */
export async function loginPolicy(db: LoginStore, username: string, source?: string, evidence?: { nasId?:string; reason?:string; secondary?:boolean }): Promise<Decision> {
  if (!username || !source || !isIP(source)) return denied();
  const rows = await db.$queryRaw<LoginRow[]>`
    SELECT n.id AS nasId, n.isActive, n.authMode,
           u.id AS userId, u.routerId AS userRouter, u.status, u.expiredAt, u.autoIsolationEnabled,
           v.id AS voucherId, v.routerId AS voucherRouter, g.router_id AS granted
      FROM nas n
      LEFT JOIN pppoe_users u ON u.username = ${username}
      LEFT JOIN hotspot_vouchers v ON v.code = ${username}
      LEFT JOIN voucher_radius_grants g ON g.voucher_id=v.id AND g.owner_id=v.routerId AND g.router_id=n.id
     WHERE n.nasname = ${source} OR n.ipAddress = ${source}
     LIMIT 2`;
  if (rows.length !== 1) return denied();
  const row = rows[0];
  if (evidence) evidence.nasId=row.nasId;
  if (row.voucherId !== null && row.userId !== null) return denied();
  const owner = row.voucherId !== null ? row.voucherRouter : row.userRouter;
  const secondary = row.voucherId !== null && row.granted === row.nasId && owner!==null;
  if (evidence) {
    evidence.secondary=secondary;
    if (!row.voucherId && !row.userId) evidence.reason='UNKNOWN';
    else if (owner && owner!==row.nasId && !secondary) evidence.reason='ROUTER_SCOPE_DENIED';
  }
  if (
    !matchesNasOwner({ id: row.nasId, isActive: flag(row.isActive) === true, authMode: row.authMode }, secondary ? row.nasId : owner)
  )
    return denied();
  if (row.voucherId !== null) return { kind: 'voucher', voucher: { id: row.voucherId, routerId: owner } };
  if (!row.userId || !row.status) return denied('المستخدم غير مسجل في النظام');

  const status = row.status;
  if (status.toLowerCase() === 'blocked') return denied('تم حظر الحساب - يرجى التواصل مع الإدارة');
  if (['stop', 'suspended'].includes(status.toLowerCase()))
    return denied('تم إيقاف الاشتراك - يرجى التواصل مع الإدارة');

  const autoIsolationEnabled = flag(row.autoIsolationEnabled);
  const expiredAt = row.expiredAt;
  if (
    autoIsolationEnabled === null ||
    (expiredAt !== null && (!(expiredAt instanceof Date) || !Number.isFinite(+expiredAt)))
  )
    return denied();
  const access = await effectiveSubscriptionAccess(
    db,
    { id: row.userId, status, expiredAt, autoIsolationEnabled },
    new Date(),
  );
  if (access === 'reject') return denied();
  if (access === 'isolation') {
    // A partial isolation must never fall back to the ordinary service group.
    const groups = await db.radusergroup.findMany({
      where: { username },
      select: { groupname: true, nas_identifier: true },
      take: 2,
    });
    if (
      groups.length !== 1 ||
      groups[0].groupname !== 'isolir' ||
      (groups[0].nas_identifier !== null && groups[0].nas_identifier !== owner)
    )
      return denied();
  }
  return { kind: 'subscriber' };
}
