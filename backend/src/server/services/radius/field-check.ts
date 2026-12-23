import type { PrismaClient } from '@prisma/client';
import { isIP } from 'node:net';
import { outcomes } from './attempts.ts';

type FieldRow = {
  id: string;
  source: string;
  declared: string | null;
  time: Date;
  outcome: string;
  card: bigint | number;
  accounted: Date | null;
  stopped: Date | null;
  ack: number | bigint | null;
  sessionKey: string | null;
  started: Date | null;
  updated: Date | null;
  closed: Date | null;
  cause: string | null;
  inputBytes: bigint | null;
  outputBytes: bigint | null;
};
const labels = {
  pending: 'لم يتأكد قرار الدخول',
  rejected: 'رفض موثّق',
  other: 'قبول حساب غير مرتبط بكرت',
  waiting: 'بانتظار المحاسبة',
  missing: 'قبول بلا محاسبة مرتبطة',
  reboot: 'إغلاق مرتبط بإعادة تشغيل الراوتر دون وصول محاسبة النهاية',
  mismatch: 'تحتاج مطابقة الجلسة إلى مراجعة',
  stale: 'تأخرت قراءة الجلسة',
  active: 'جلسة مفتوحة بقراءة حديثة',
  ended: 'وصلت محاسبة النهاية',
};
const maxRows = 30;

function state(row: FieldRow, now: Date, duplicate: boolean): keyof typeof labels {
  if (row.outcome === 'PENDING') return 'pending';
  if (row.outcome !== 'ACCEPT') return Object.hasOwn(outcomes, row.outcome) ? 'rejected' : 'pending';
  if (!row.card) return 'other';
  if (!row.accounted && !row.sessionKey && !row.stopped)
    return +now - +row.time < 15_000 ? 'waiting' : 'missing';
  // FreeRADIUS accounting timestamps have second precision. A SQL close alone
  // (e.g. manual stale-session cleanup) is not evidence of an echoed Stop.
  if (
    duplicate ||
    !row.accounted ||
    !row.sessionKey ||
    !row.started ||
    +row.started < Math.floor(+row.time / 1000) * 1000 ||
    +row.started > +now ||
    (row.updated && (+row.updated < +row.started || +row.updated > +now)) ||
    (row.inputBytes !== null && row.inputBytes < 0n) ||
    (row.outputBytes !== null && row.outputBytes < 0n)
  )
    return 'mismatch';
  if (
    row.closed &&
    !row.stopped &&
    row.cause === 'NAS-Reboot' &&
    +row.closed >= +(row.updated ?? row.started) &&
    +row.closed <= +now
  )
    return 'reboot';
  if (row.closed || row.stopped)
    return row.closed &&
      row.stopped &&
      +row.closed === +row.stopped &&
      +row.closed >= +row.started &&
      +row.closed <= +now
      ? 'ended'
      : 'mismatch';
  return +now - +(row.updated ?? row.started) >= 900_000 ? 'stale' : 'active';
}

// Read-only, bounded by the router/time index. Match persisted evidence before
// returning counters. The session ID, full Class and voucher code stay on the server.
export async function fieldCheck(
  db: Pick<PrismaClient, '$queryRaw'>,
  routerId: string,
  addresses: string[],
  since: number | null,
) {
  const [primary, secondary = primary] = addresses;
  if (!primary || addresses.length > 2 || !addresses.every((ip) => isIP(ip) === 4))
    throw Error('NAS address');
  const [{ now }] = await db.$queryRaw<{ now: Date }[]>`SELECT UTC_TIMESTAMP(3) AS now`;
  if (since !== null && (!Number.isSafeInteger(since) || since > +now || since < +now - 86_400_000))
    return null;
  const start = since === null ? now : new Date(since);
  const rows =
    since === null
      ? []
      : await db.$queryRaw<FieldRow[]>`
    SELECT t.id,t.source_ip AS source,t.declared_ip AS declared,t.created_at AS time,t.outcome,
      t.voucher_id IS NOT NULL AS card,t.accounted_at AS accounted,t.stopped_at AS stopped,
      t.disconnect_ack AS ack,t.session_key AS sessionKey,
      r.acctstarttime AS started,r.acctupdatetime AS updated,r.acctstoptime AS closed,r.acctterminatecause AS cause,
      r.acctinputoctets AS inputBytes,r.acctoutputoctets AS outputBytes
    FROM (
      SELECT id,source_ip,declared_ip,created_at,outcome,voucher_id,accounted_at,stopped_at,disconnect_ack,session_key
      FROM radius_attempts WHERE router_id=${routerId} AND source_ip IN (${primary},${secondary})
        AND created_at > ${start} AND created_at <= ${now}
      ORDER BY created_at,id LIMIT 31
    ) t
    LEFT JOIN hotspot_vouchers v ON v.id=t.voucher_id
    LEFT JOIN radacct r ON r.acctuniqueid=t.session_key AND r.nasipaddress=t.source_ip
      AND BINARY r.username=BINARY v.code
    ORDER BY t.created_at,t.id`;
  const scoped = rows.filter((r) => addresses.includes(r.source));
  const samples = scoped.slice(0, maxRows).map((row) => {
    const duplicate =
      !!row.sessionKey && scoped.some((other) => other !== row && other.sessionKey === row.sessionKey);
    const status = state(row, now, duplicate);
    const linked = status === 'active' || status === 'ended' || status === 'stale';
    return {
      ref: row.id.slice(-8),
      time: row.time,
      source: row.source,
      differentAddress: row.declared ? row.declared !== row.source : null,
      decision: Object.hasOwn(outcomes, row.outcome) ? outcomes[row.outcome] : labels.pending,
      status,
      label: labels[status],
      ack: row.ack === null ? null : Boolean(row.ack),
      inputBytes: linked ? (row.inputBytes?.toString() ?? null) : null,
      outputBytes: linked ? (row.outputBytes?.toString() ?? null) : null,
      lastReading: linked ? (row.closed ?? row.updated ?? row.started) : null,
    };
  });
  return { start, checkedAt: now, truncated: scoped.length > maxRows, samples };
}
