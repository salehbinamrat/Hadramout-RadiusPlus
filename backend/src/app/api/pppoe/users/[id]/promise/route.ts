import { type NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, canAccessRouter } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { managePppSecret, kickPppoeSession } from '@/server/services/mikrotik/ppp-secret.service';
import { onlineRouterSelect, subscriberRouterEvidence, serviceInvoiceTypes } from '@/server/services/radius/access-policy';
import { sendDisconnectRequest } from '@/server/services/radius/coa.service';
import { disconnectSessions } from '@/server/services/radius/verified-disconnect';
import { sendIsolationNotice } from '@/server/services/notifications/isolation-notice.service';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };
const identity = { id: true, areaId: true, routerId: true, approvalStatus: true } as const;
const account = {
  ...identity, username: true, status: true, updatedAt: true, createdAt: true,
  password: true, ipAddress: true, syncedToRadius: true, connectionType: true,
  profile: { select: { groupName: true, mikrotikProfileName: true } },
  router: { select: { ...onlineRouterSelect, port: true } },
} as const;
type Account = Prisma.pppoeUserGetPayload<{ select: typeof account }>;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

class PromiseConflict extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

function failure(error: unknown) {
  if (error instanceof PromiseConflict) return json({ error: error.message }, error.status);
  return json({ error: 'Internal server error' }, 500);
}

function checkApproval(value: string | null) {
  if (value !== null && value !== 'approved') throw new PromiseConflict('التسجيل غير معتمد.');
}

export async function GET(_request: NextRequest, { params }: Context) {
  try {
    const auth = await requirePermission('customers.view');
    if (!auth.authorized) return auth.response;
    const operator = await resolveSessionOperatorScope(auth.session);
    const scope = buildPppoeScopeWhere(operator);
    if (!scope.allowed) return json({ error: 'Forbidden' }, 403);
    const { id } = await params;
    const user = await prisma.pppoeUser.findFirst({
      where: { ...scope.where, id },
      select: identity,
    });
    if (!user || user.id !== id || !canAccessPppoeRecord(operator, user)) return json({ error: 'User not found' }, 404);
    checkApproval(user.approvalStatus);
    const promises = await prisma.paymentPromise.findMany({
      where: {
        pppoeUserId: id,
        pppoeUser: { ...scope.where, id, areaId: user.areaId, routerId: user.routerId, approvalStatus: user.approvalStatus },
      },
      select: {
        id: true, status: true, promiseDate: true, notes: true, createdAt: true, createdByRole: true,
        ...(operator.isGlobal && { latitude: true, longitude: true }),
      },
      orderBy: { createdAt: 'desc' },
    });
    return json({ promises });
  } catch (error) {
    return failure(error);
  }
}

async function parsePromise(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.promiseDate !== 'string') throw new PromiseConflict('promiseDate is required', 400);
  const promiseDate = new Date(body.promiseDate);
  if (!Number.isFinite(promiseDate.getTime()) || promiseDate <= new Date()) {
    throw new PromiseConflict('promiseDate must be in the future', 400);
  }
  const { invoiceId, notes, latitude, longitude } = body;
  if ((invoiceId != null && typeof invoiceId !== 'string') || (notes != null && typeof notes !== 'string') ||
      (latitude != null && (!Number.isFinite(latitude) || Math.abs(latitude) > 90)) ||
      (longitude != null && (!Number.isFinite(longitude) || Math.abs(longitude) > 180))) {
    throw new PromiseConflict('Invalid payment promise', 400);
  }
  return {
    invoiceId: invoiceId?.trim() || null, promiseDate, notes: notes?.trim() || null,
    latitude: latitude ?? null, longitude: longitude ?? null,
  };
}

async function replaceRadiusAccess(tx: Prisma.TransactionClient, user: Account, isolating: boolean, group: string) {
  // Explicit null targets only the global records; never broaden to the subscriber's other NAS rows.
  const target = { username: user.username, nas_identifier: user.routerId };
  await tx.radcheck.deleteMany({
    where: { ...target, attribute: { in: ['Auth-Type', 'NAS-IP-Address', 'Cleartext-Password'] } },
  });
  await tx.radcheck.create({ data: { ...target, attribute: 'Cleartext-Password', op: ':=', value: user.password } });
  await tx.radusergroup.deleteMany({ where: target });
  await tx.radusergroup.create({ data: { ...target, groupname: group, priority: 1 } });
  await tx.radreply.deleteMany({ where: { ...target, attribute: 'Framed-IP-Address' } });
  if (!isolating) {
    await tx.radreply.deleteMany({ where: { ...target, attribute: 'Reply-Message' } });
    if (user.ipAddress) {
      await tx.radreply.create({ data: { ...target, attribute: 'Framed-IP-Address', op: ':=', value: user.ipAddress } });
    }
  }
}

async function changePromise(request: NextRequest, { params }: Context, cancel: boolean) {
  try {
    const auth = await requirePermission('customers.edit');
    if (!auth.authorized) return auth.response;
    const operator = await resolveSessionOperatorScope(auth.session);
    const scope = buildPppoeScopeWhere(operator);
    if (!scope.allowed) return json({ error: 'Forbidden' }, 403);
    const { id } = await params;
    const input = cancel ? null : await parsePromise(request);
    const result = await prisma.$transaction(async tx => {
      // Match the collector's lock order. Parallel requests see the previous promise before creating another.
      if (input?.invoiceId) {
        await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${input.invoiceId} AND userId = ${id} FOR UPDATE`;
      }
      await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${id} FOR UPDATE`;
      const user = await tx.pppoeUser.findFirst({ where: { ...scope.where, id }, select: account });
      if (!user || user.id !== id || !canAccessPppoeRecord(operator, user)) {
        throw new PromiseConflict('User not found', 404);
      }
      checkApproval(user.approvalStatus);
      if (user.status !== 'active' && user.status !== 'isolated') {
        throw new PromiseConflict('حالة المشترك لا تسمح بتعديل وعد السداد.');
      }

      const active = await tx.paymentPromise.findFirst({
        where: { pppoeUserId: id, status: 'active' }, select: { id: true, invoiceId: true },
      });
      if (input && active) throw new PromiseConflict('User already has an active payment promise.');
      if (!input && !active) throw new PromiseConflict('No active payment promise found', 404);

      // A cancelled wallet or package promise must not cut off paid service.
      // Missing, settled, cancelled or reassigned bills cannot authorize a hold.
      const invoiceId = input ? input.invoiceId : active?.invoiceId;
      let subscriptionBill = true;
      if (invoiceId) {
        const bill = await tx.invoice.findFirst({
          where: { id: invoiceId, userId: id, status: { in: ['PENDING', 'OVERDUE'] }, paidAt: null },
          select: { id: true, invoiceType: true },
        });
        if (input && (!bill || bill.id !== invoiceId)) throw new PromiseConflict('Invalid invoiceId for this user', 400);
        subscriptionBill = !!bill && bill.id === invoiceId && serviceInvoiceTypes.some(type => type === bill.invoiceType);
      }
      const now = new Date();
      const restore = !cancel && subscriptionBill && user.status === 'isolated' && !await tx.suspendRequest.findFirst({
        where: { userId: id, status: 'APPROVED', startDate: { lte: now }, endDate: { gt: now } }, select: { id: true },
      });
      const nextStatus = cancel && subscriptionBill ? 'isolated' : restore ? 'active' : user.status;
      const change = nextStatus !== user.status;
      if (change && !canAccessRouter(operator, user.routerId)) throw new PromiseConflict('Forbidden', 403);
      if (change && user.routerId !== null) {
        const router = user.router;
        if (!router || router.id !== user.routerId ||
            !(await subscriberRouterEvidence(tx, [router])).get(router.id)?.liveHost) {
          throw new PromiseConflict('Router unavailable', 403);
        }
        if (router.authMode === 'local' && (user.syncedToRadius || user.connectionType !== 'PPPOE')) {
          throw new PromiseConflict('تعذّر التحقق من ملكية الحساب المحلي.');
        }
      }
      let promise = null;
      if (input) {
        promise = await tx.paymentPromise.create({
          data: { ...input, pppoeUserId: id, status: 'active', createdByAdminId: auth.userId, createdByRole: 'admin' },
          select: { id: true, status: true, promiseDate: true },
        });
      } else {
        const broken = await tx.paymentPromise.updateMany({
          where: { id: active!.id, pppoeUserId: id, status: 'active' }, data: { status: 'broken' },
        });
        if (broken.count !== 1) throw new PromiseConflict('Payment promise changed.');
      }
      if (!change) return { promise, effect: null };

      const local = user.router?.authMode === 'local';
      const group = cancel ? 'isolir' : (local && user.profile?.mikrotikProfileName) || user.profile?.groupName;
      if (!group) throw new PromiseConflict('لا توجد باقة لاستعادة الخدمة.');
      const updated = await tx.pppoeUser.update({
        where: {
          id, updatedAt: user.updatedAt, username: user.username, status: user.status,
          routerId: user.routerId, areaId: user.areaId, approvalStatus: user.approvalStatus,
        },
        data: { status: nextStatus }, select: { updatedAt: true },
      });
      if (!local) await replaceRadiusAccess(tx, user, cancel, group);
      return { promise, effect: { user, group, status: nextStatus, updatedAt: updated.updatedAt } };
    }, { isolationLevel: 'ReadCommitted' });

    // Only act after commit and only while the subscriber still belongs to this operator and NAS.
    if (result.effect) {
      const { user, group, status, updatedAt } = result.effect;
      const current = async () => {
        const live = await resolveSessionOperatorScope(auth.session);
        if (!canAccessPppoeRecord(live, user) || !canAccessRouter(live, user.routerId)) return false;
        const row = await prisma.pppoeUser.findFirst({
          where: { id, username: user.username, status, updatedAt, routerId: user.routerId,
            areaId: user.areaId, approvalStatus: user.approvalStatus },
          select: { username: true },
        });
        return row?.username === user.username;
      };
      try {
        if (user.routerId && user.router?.authMode === 'radius') {
          await disconnectSessions(user, sendDisconnectRequest, current);
        } else if (user.routerId && user.router?.authMode === 'local' && await current()) {
          const router = user.router;
          const host = (await subscriberRouterEvidence(prisma, [router])).get(router.id)?.liveHost;
          if (host) {
            const action = await managePppSecret(router.id, 'enable', {
              username: user.username, password: user.password, profile: group,
              expected: { id, updatedAt, host, port: router.port },
            });
            if (action.success && await current()) await kickPppoeSession(router.id, user.username, { host, port: router.port, current });
          }
        }
      } catch {
        console.warn('[PaymentPromise] Session refresh unavailable');
      }
      if (cancel && await current().catch(() => false)) {
        await sendIsolationNotice(user.id).catch(() => console.warn('[PaymentPromise] Notice unavailable'));
      }
    }
    return result.promise
      ? json({ success: true, message: 'Payment promise created successfully.', promise: result.promise }, 201)
      : json({ success: true, message: result.effect ? 'Payment promise cancelled. User re-isolated.' : 'Payment promise cancelled.' });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  return changePromise(request, context, false);
}

export async function DELETE(request: NextRequest, context: Context) {
  return changePromise(request, context, true);
}
