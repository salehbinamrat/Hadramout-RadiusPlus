import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readBoundedJson } from '@/lib/read-bounded-json';
import { prisma } from '@/server/db/client';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { readAgentSessions, SessionPageChanged, SessionScopeUnavailable, type AgentSessionRow } from '@/server/services/radius/agent-session-page';

const headers = { 'Cache-Control': 'private, no-store' };
const pageSchema = z.object({
  search: z.string().trim().max(64).optional(),
  after: z.string().regex(/^[1-9]\d{0,18}$/).refine(s => s.length < 19 || s <= '9223372036854775807').optional(),
  limit: z.number().int().min(1).max(100).default(50),
}).strict();

function formatBytes(value: bigint | null): string {
  if (value === null) return '—';
  const bytes = Number(value);
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, exp)).toFixed(2)} ${units[exp]}`;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function sessionView(row: AgentSessionRow, legacy: boolean, now: number) {
  // An unsigned INT can arrive as bigint through the MariaDB Prisma adapter.
  const duration = row.acctsessiontime != null ? Number(row.acctsessiontime)
    : row.acctstarttime ? Math.max(0, Math.floor((now - row.acctstarttime.getTime()) / 1000)) : null;
  const common = {
    id: row.radacctid.toString(), username: row.username, framedIpAddress: row.framedipaddress,
    callingStationId: row.callingstationid, acctStartTime: row.acctstarttime?.toISOString() ?? null,
    acctSessionTime: duration, durationFormatted: formatDuration(duration),
    uploadFormatted: formatBytes(row.acctinputoctets), downloadFormatted: formatBytes(row.acctoutputoctets),
    expiresAt: row.expiresAt?.toISOString() ?? null, profileName: row.profileName, routerName: row.routerName,
  };
  if (!legacy) return common;
  return {
    ...common, nasIpAddress: row.nasipaddress, nasPortId: row.nasportid,
    calledStationId: row.calledstationid, acctSessionId: row.acctsessionid,
    acctInputOctets: Number(row.acctinputoctets ?? 0), acctOutputOctets: Number(row.acctoutputoctets ?? 0),
    acctSessionTime: duration ?? 0,
  };
}

function invalid(status = 400) {
  return NextResponse.json({ error: 'راجع معايير البحث وحدود الصفحة.' }, { status, headers });
}

async function list(request: Request, legacy: boolean) {
  try {
    const auth = await requireAgentAuth(request, 'sessions');
    if (!auth.authorized) return auth.response;
    let page = 1;
    let limit: number;
    let search: string | undefined, after: string | undefined;
    if (legacy) {
      const params = new URL(request.url).searchParams;
      const p = params.get('page') ?? '1', n = params.get('limit') ?? '1000';
      if (!/^[1-9]\d{0,5}$/.test(p) || !/^[1-9]\d{0,3}$/.test(n) ||
          Number(p) > 100000 || Number(n) > 1000) return invalid();
      page = Number(p);
      limit = Number(n);
    } else {
      // Card codes, MACs and search terms must not be written to access-log URLs.
      let body: unknown;
      try {
        body = await readBoundedJson(request, 1024);
      } catch (error) {
        return invalid(error instanceof RangeError ? 413 : 400);
      }
      const parsed = pageSchema.safeParse(body);
      if (!parsed.success) return invalid();
      ({ search, after, limit } = parsed.data);
    }
    const { rows, partial } = await readAgentSessions(prisma, auth.agentId, page, limit, {
      version: auth.sessionVersion, search, after, totals: !legacy,
    });
    const now = Date.now();
    const sessions = rows.slice(0, limit).map(row => sessionView(row, legacy, now));
    const hasMore = rows.length > limit;
    if (legacy) return NextResponse.json({ sessions, page, limit, hasMore }, { headers });
    const first = rows[0];
    const stats = first
      ? { total: Number(first.qty), upload: first.up, download: first.down }
      : { total: 0, upload: '0', download: '0' };
    return NextResponse.json({ sessions, stats, partial, limit, hasMore,
      nextCursor: hasMore ? sessions.at(-1)?.id : null }, { headers });
  } catch (error) {
    if (error instanceof SessionScopeUnavailable) {
      return NextResponse.json({ error: 'تعذّر تأكيد شبكة الجلسات. راجع ربط الراوتر مع الإدارة.' }, { status: 403, headers });
    }
    if (error instanceof SessionPageChanged) {
      return NextResponse.json({ error: 'تغيرت الجلسات. ارجع إلى الصفحة الأولى.' }, { status: 409, headers });
    }
    return NextResponse.json({ error: 'تعذر تحميل جلسات الوكيل.' }, { status: 500, headers });
  }
}

export async function GET(request: Request) {
  return list(request, true);
}

export async function POST(request: Request) {
  return list(request, false);
}
