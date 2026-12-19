import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { logActivity } from '@/server/services/activity-log.service';
import { restoreUserAccess } from '@/server/services/pppoe-restore.service';

/**
 * Repair for customers wrongly stopped by the old auto-stop job, which
 * stopped every 'isolated' user whose expiredAt was >30 days old — including
 * customers on an approved suspend (cuti), customers who had paid, and
 * customers isolated only hours before.
 *
 * GET  → list 'stop' customers with the reasons they look wrongly stopped
 * POST { userIds: string[] } → restore the selected customers to 'active'
 */

const DAY = 24 * 60 * 60 * 1000;

type Candidate = {
  id: string;
  username: string;
  name: string;
  customerId: string | null;
  subscriptionType: string;
  expiredAt: Date | null;
  stoppedAt: Date;
  reasons: string[];
  manualStop: boolean;
};

async function findCandidates(scope: Record<string, unknown>): Promise<Candidate[]> {
  const stopped = await prisma.pppoeUser.findMany({
    where: { status: 'stop', ...scope },
    select: {
      id: true, username: true, name: true, customerId: true,
      subscriptionType: true, expiredAt: true, updatedAt: true,
      suspendRequests: {
        where: { status: { in: ['APPROVED', 'COMPLETED'] } },
        select: { status: true, startDate: true, endDate: true },
      },
      invoices: {
        select: { status: true, dueDate: true, paidAt: true },
        orderBy: { dueDate: 'desc' },
        take: 12,
      },
    },
  });

  const result: Candidate[] = [];
  for (const u of stopped) {
    const stoppedAt = u.updatedAt;
    const limit = new Date(stoppedAt.getTime() - 30 * DAY);
    const reasons: string[] = [];

    if (u.suspendRequests.length > 0) {
      reasons.push('في حالة إيقاف مؤقت معتمد');
    }

    const overdue = u.invoices.filter((i) => i.status === 'OVERDUE');
    const unpaid = u.invoices.filter((i) => i.status === 'OVERDUE' || i.status === 'PENDING');
    const paidRecently = u.invoices.some(
      (i) => i.status === 'PAID' && i.paidAt && i.paidAt.getTime() >= stoppedAt.getTime() - 35 * DAY,
    );
    if (paidRecently && unpaid.length === 0) {
      reasons.push('لا توجد فاتورة متأخرة، ويوجد سداد خلال ≤35 يوماً قبل الإيقاف');
    }

    if (u.subscriptionType === 'POSTPAID') {
      if (!overdue.some((i) => i.dueDate < limit)) {
        reasons.push('دفع آجل دون فاتورة متأخرة لأكثر من 30 يوماً');
      }
    } else if (!u.expiredAt || u.expiredAt >= limit) {
      reasons.push('دفع مسبق لم تنتهِ صلاحيته لأكثر من 30 يوماً وقت الإيقاف');
    }

    if (reasons.length === 0) continue;

    // A manual stop is logged by the status endpoint; auto-stop never logged.
    const manual = await prisma.activityLog.findFirst({
      where: {
        action: 'status_change',
        description: { contains: `Changed user ${u.username} status from` },
        AND: [{ description: { endsWith: 'to stop' } }],
      },
      select: { id: true },
    });

    result.push({
      id: u.id,
      username: u.username,
      name: u.name,
      customerId: u.customerId,
      subscriptionType: u.subscriptionType,
      expiredAt: u.expiredAt,
      stoppedAt,
      reasons,
      manualStop: !!manual,
    });
  }
  return result.sort((a, b) => b.stoppedAt.getTime() - a.stoppedAt.getTime());
}

export async function GET() {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(authCheck.session));
    if (!scope.allowed) return NextResponse.json({ error: 'لا يمكنك عرض هذه القائمة.' }, { status: 403 });
    const candidates = await findCandidates(scope.where);
    return NextResponse.json({ success: true, data: candidates });
  } catch (e) {
    console.error('[REPAIR_AUTO_STOP] list failed:', e);
    return NextResponse.json({ success: false, error: 'تعذّرت مراجعة الإيقاف التلقائي.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;

  try {
    const body = await request.json().catch(() => ({}));
    const userIds: unknown = body?.userIds;
    if (!Array.isArray(userIds) || userIds.length === 0 || !userIds.every((x) => typeof x === 'string')) {
      return NextResponse.json({ success: false, error: 'userIds (string[]) مطلوب' }, { status: 400 });
    }

    // Only customers the list above flags. Activating any other stopped
    // customer is the ordinary status change, not this repair.
    const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(session));
    if (!scope.allowed) return NextResponse.json({ error: 'لا يمكنك تعديل هذه القائمة.' }, { status: 403 });
    const allowed = new Set((await findCandidates(scope.where)).map((c) => c.id));
    const results = [];
    for (const id of new Set(userIds as string[])) {
      if (!allowed.has(id)) {
        results.push({ id, username: id, restored: false, message: 'غير مؤهل لإصلاح الإيقاف التلقائي' });
        continue;
      }
      try {
        const r = await restoreUserAccess(id, ['stop'], 'REPAIR_AUTO_STOP', scope.where);
        results.push({ id, ...r });
        if (r.restored) {
          await logActivity({
            username: session.user?.email || 'system',
            userRole: session.user?.role || 'unknown',
            action: 'status_change',
            description: `Repair auto-stop: user ${r.username} status from stop to active`,
            module: 'pppoe',
            status: 'success',
            metadata: { userId: id, repair: 'auto_stop' },
            request,
          }).catch(() => console.warn('[REPAIR_AUTO_STOP] Activity log unavailable'));
        }
      } catch {
        results.push({ id, restored: false, message: 'تعذّرت إعادة التفعيل.' });
      }
    }

    return NextResponse.json({
      success: true,
      restored: results.filter((r) => r.restored).length,
      results,
    });
  } catch (e) {
    console.error('[REPAIR_AUTO_STOP] restore failed:', e);
    return NextResponse.json({ success: false, error: 'تعذّرت مراجعة الإيقاف التلقائي.' }, { status: 500 });
  }
}
