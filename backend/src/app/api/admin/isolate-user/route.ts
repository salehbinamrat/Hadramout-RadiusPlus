import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, canAccessRouter } from '@/server/auth/tenant-scope';
import { deliverAccessTransition, recordAccessTransition } from '@/server/services/subscriber-access-transition';
import { sendIsolationNotice } from '@/server/services/notifications/isolation-notice.service';
import { parseBody, z } from '@/lib/parse-body';

// Zod schema for isolate-user — prevents mass assignment and validates input
const isolateUserSchema = z.object({
  username: z.string().min(1).max(64),
  reason: z.string().max(500).optional(),
});

/**
 * POST /api/admin/isolate-user
 * Manual isolation by username — native Next.js (no NestJS backend).
 * Body: { username, reason }
 */
export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('customers.isolate');
    if (!authCheck.authorized) return authCheck.response;

    const { data, error } = await parseBody(request, isolateUserSchema);
    if (error) return error;
    const { username, reason } = data;

    const operator = await resolveSessionOperatorScope(authCheck.session);
    const scope = buildPppoeScopeWhere(operator);
    const forbidden = () => NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    if (!scope.allowed) return forbidden();

    const user = await prisma.pppoeUser.findFirst({
      where: { ...scope.where, username },
      select: { id: true, username: true, updatedAt: true, routerId: true, areaId: true, status: true, approvalStatus: true },
    });
    if (!user || !canAccessPppoeRecord(operator, user)) {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 });
    }
    if (!canAccessRouter(operator, user.routerId)) return forbidden();

    const conflict = () => NextResponse.json({ success: false, error: 'تعذّر عزل الحساب بحالته الحالية' }, { status: 409 });
    if (user.approvalStatus !== null && user.approvalStatus !== 'approved') return conflict();
    if (user.status !== 'isolated') {
      // Never demote a staff block or overwrite a concurrent renewal.
      if (user.status !== 'active') return conflict();
      const transition = await prisma.$transaction(async tx => {
        const changed = await tx.pppoeUser.updateMany({
          where: { ...scope.where, ...user },
          data: { status: 'isolated', comment: reason || 'Manual isolation' },
        });
        return changed.count === 1 ? recordAccessTransition(tx, user.id, 'isolated') : null;
      }, { isolationLevel: 'ReadCommitted' });
      if (!transition) return conflict();
      await deliverAccessTransition(transition);
      await sendIsolationNotice(user.id);
    }

    return NextResponse.json({
      success: true,
      message: `User ${username} isolated successfully`,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
