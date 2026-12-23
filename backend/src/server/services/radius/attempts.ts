import type { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

export const outcomes: Record<string, string> = {
  ACCEPT: 'قُبل الدخول',
  PENDING: 'لم يتأكد إتمام المصادقة',
  AUTH: 'رفض المصادقة بعد مراجعة السياسة',
  UNKNOWN: 'الحساب غير مسجل',
  POLICY: 'لم تستوفَ سياسة الدخول',
  CHANGED: 'تغيرت حالة الحساب أثناء الدخول',
  ADMIN_DISABLED: 'الكرت موقوف',
  ROUTER_SCOPE_DENIED: 'الشبكة غير مصرح بها للكرت',
  CALENDAR_EXPIRED: 'انتهت الصلاحية',
  DATA_QUOTA_EXCEEDED: 'نفد رصيد البيانات',
  USAGE_DURATION_EXCEEDED: 'نفد وقت الاستخدام',
  SIMULTANEOUS_LIMIT: 'اكتمل عدد الأجهزة المسموح',
  INVALID_CREDENTIAL_CONFIG: 'بيانات الدخول غير مكتملة',
  INVALID_VALIDITY_CONFIG: 'خلل في الصلاحية',
  INVALID_ACCOUNT_CONFIG: 'حالة الحساب غير صالحة',
  INVALID_QUOTA_CONFIG: 'راجع حدود الباقة',
};
export type Attempt = {
  id: string;
  routerId: string;
  source: string;
  declared: string | null;
  elapsed: number | null;
};
export function attempt(routerId: string, source: string, declared: unknown, start: unknown): Attempt {
  const elapsed = Date.now() - Number(start);
  return {
    id: randomBytes(16).toString('hex'),
    routerId,
    source,
    declared: typeof declared === 'string' && isIP(declared) ? declared : null,
    elapsed: Number.isInteger(elapsed) && elapsed >= 0 && elapsed < 60000 ? elapsed : null,
  };
}

async function save(db: Prisma.TransactionClient, a: Attempt, outcome: string, voucherId: string | null) {
  await db.$executeRaw`
    INSERT INTO radius_attempts
      (id,router_id,source_ip,declared_ip,elapsed_ms,created_at,outcome,voucher_id)
    VALUES (${a.id},${a.routerId},${a.source},${a.declared},${a.elapsed},UTC_TIMESTAMP(3),${outcome},${voucherId})`;
}

// The reject hook runs after failed PAP/CHAP as well as policy rejections.
// Never infer the owner from a username or from the NAS-IP-Address attribute.
export async function noteDecision(
  db: PrismaClient,
  source: string,
  body: Record<string, unknown>,
  acceptedRouter?: string,
) {
  if (!isIP(source)) return;
  try {
    if (acceptedRouter) {
      await save(db, attempt(acceptedRouter, source, body.declared, body.started), 'ACCEPT', null);
      return;
    }
    const rows = await db.router.findMany({
      where: { OR: [{ nasname: source }, { ipAddress: source }] },
      take: 2,
      select: { id: true, isActive: true, authMode: true },
    });
    if (rows.length !== 1 || !rows[0].isActive || rows[0].authMode !== 'radius') return;
    const reason = String(body.reason || 'AUTH');
    const known = Object.hasOwn(outcomes, reason) && reason !== 'ACCEPT' && reason !== 'PENDING';
    await save(db, attempt(rows[0].id, source, body.declared, body.started), known ? reason : 'POLICY', null);
  } catch {
    console.warn('[RADIUS] تعذر تسجيل دليل المصادقة');
  }
}

// A row lock serializes competing post-auth callbacks across application workers.
// Hold a slot until the SQL Start arrives, bounded for lost replies and legacy NASes.
export async function reserveAdmission(
  db: PrismaClient,
  a: Attempt,
  card: { id: string; routerId: string | null },
  code: string,
) {
  return db.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<{ sharedUsers: number | null }[]>`
      SELECT (SELECT p.sharedUsers FROM hotspot_profiles p WHERE p.id=v.profileId) AS sharedUsers FROM hotspot_vouchers v
      WHERE v.id=${card.id} AND v.code=${code} AND v.routerId <=> ${card.routerId}
        AND v.pausedAt IS NULL AND v.cancelledAt IS NULL AND v.status IN ('ACTIVE','WAITING','SOLD')
        AND (v.routerId IS NULL OR v.routerId=${a.routerId} OR EXISTS (
          SELECT 1 FROM voucher_radius_grants g WHERE g.voucher_id=v.id AND g.owner_id=v.routerId AND g.router_id=${a.routerId}))
      FOR UPDATE`;
      if (rows.length !== 1 || rows[0].sharedUsers === null) return 'CHANGED';
      const max = Number(rows[0].sharedUsers);
      if (!Number.isSafeInteger(max) || max < 0) return 'CHANGED';
      if (max > 0) {
        // One statement snapshot: Start may move a slot from pending to active
        // between separate reads even while we hold the voucher row lock.
        const [slots] = await tx.$queryRaw<{ n: bigint }[]>`
        SELECT
          (SELECT COUNT(*) FROM radacct WHERE username=${code} AND acctstoptime IS NULL) +
          (SELECT COUNT(*) FROM radius_attempts WHERE voucher_id=${card.id}
           AND created_at > UTC_TIMESTAMP(3) - INTERVAL 15 SECOND
           AND outcome IN ('PENDING','ACCEPT') AND accounted_at IS NULL) AS n`;
        if (Number(slots.n) >= max) return 'SIMULTANEOUS_LIMIT';
      }
      await save(tx, a, 'PENDING', card.id);
      return 'OK';
    },
    { isolationLevel: 'ReadCommitted', maxWait: 1000, timeout: 3000 },
  );
}

// RFC 2865 §5.25. Preserve an existing Class. Only an echoed opaque tag, matching
// source, voucher and persisted SQL session can prove accounting for this login.
export async function linkAccounting(db: PrismaClient, body: Record<string, unknown>) {
  const tag = String(body.tag || '').toLowerCase();
  const key = String(body.uniqueSessionId || '');
  const source = String(body.nasIp || '');
  if (!/^4852[0-9a-f]{32}$/.test(tag) || !isIP(source) || !/^[a-f0-9]{32}$/i.test(key)) return;
  const status = String(body.statusType || '').toLowerCase();
  if (!['start', 'interim-update', 'alive', 'stop'].includes(status)) return;
  try {
    await db.$executeRaw`
      UPDATE radius_attempts t JOIN hotspot_vouchers v ON v.id=t.voucher_id
      JOIN radacct r ON r.acctuniqueid=${key} AND BINARY r.username=BINARY v.code AND r.nasipaddress=t.source_ip
      SET t.session_key=r.acctuniqueid, t.accounted_at=COALESCE(t.accounted_at,UTC_TIMESTAMP(3)),
          t.stopped_at=CASE WHEN ${status}='stop' THEN COALESCE(t.stopped_at,r.acctstoptime) ELSE t.stopped_at END
      WHERE t.id=${tag.slice(4)} AND t.source_ip=${source} AND t.outcome='ACCEPT'
      AND (t.session_key IS NULL OR t.session_key=r.acctuniqueid)
      AND t.created_at >= UTC_TIMESTAMP(3) - INTERVAL 24 HOUR`;
  } catch {
    console.warn('[RADIUS] تعذر ربط دليل الجلسة');
  }
}

export async function recentAttempts(db: PrismaClient, routerId: string, addresses: string[]) {
  if (!addresses.length) return [];
  const rows = await db.$queryRaw<
    Array<{
      id: string;
      source: string;
      declared: string | null;
      elapsed: number | null;
      outcome: string;
      disconnectAck: number | bigint | null;
      time: Date;
      accounted: Date | null;
      stopped: Date | null;
      card: number | bigint;
    }>
  >`SELECT id,source_ip AS source,declared_ip AS declared,elapsed_ms AS elapsed,outcome,
    disconnect_ack AS disconnectAck,created_at AS time,accounted_at AS accounted,stopped_at AS stopped,voucher_id IS NOT NULL AS card
    FROM radius_attempts WHERE router_id=${routerId}
    AND created_at>=UTC_TIMESTAMP(3) - INTERVAL 24 HOUR ORDER BY created_at DESC LIMIT 30`;
  return rows
    .filter((r) => addresses.includes(r.source))
    .map((r) => ({
      disconnectAck: r.disconnectAck === null ? null : Boolean(r.disconnectAck),
      ref: r.id.slice(-8),
      time: r.time,
      source: r.source,
      declared: r.declared,
      elapsed: r.elapsed === null ? null : Number(r.elapsed),
      accepted: r.outcome === 'ACCEPT',
      pending: r.outcome === 'PENDING',
      label: outcomes[r.outcome] || outcomes.POLICY,
      card: Boolean(r.card),
      accounted: r.accounted,
      stopped: r.stopped,
    }));
}
