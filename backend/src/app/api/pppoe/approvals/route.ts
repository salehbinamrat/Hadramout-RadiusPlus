import type { NextRequest } from 'next/server';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';
import { ok, badRequest, conflict, forbidden, notFound, serverError } from '@/lib/api-response';
import { prisma } from '@/server/db/client';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { approvePppoeUser, rejectPppoeUser } from '@/server/services/pppoe.service';

function receipt(data: unknown) {
  const response = ok(data);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export async function GET(_request: NextRequest) {
  const auth = await requirePermission('customers.view');
  if (!auth.authorized) return auth.response;
  try {
    const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(auth.session));
    if (!scope.allowed) return forbidden();
    const canReview = (await checkPermission(auth.userId, 'customers.edit')).authorized;
    const users = await prisma.pppoeUser.findMany({
      where: { ...scope.where, approvalStatus: 'pending' },
      select: {
        id: true, username: true, name: true, customerId: true, phone: true,
        subscriptionType: true, createdAt: true, approvalStatus: true,
        profile: { select: { name: true, price: true } },
        area: { select: { name: true } },
        router: { select: { name: true } },
        registeredByTechnician: { select: { name: true } },
        ...(canReview && {
          comment: true, odp: true, email: true, address: true, latitude: true, longitude: true,
          idCardNumber: true, idCardPhoto: true, installationPhotos: true,
        }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return receipt({ users });
  } catch {
    return serverError();
  }
}

export async function POST(request: NextRequest) {
  const auth = await requirePermission('customers.edit');
  if (!auth.authorized) return auth.response;
  const adminId = auth.session.user?.id;
  if (!adminId) return forbidden();
  const adminName = auth.session.user?.name || 'Admin';

  try {
    const body = await request.json().catch(() => null);
    const { userId, action, reason } = body ?? {};
    if (typeof userId !== 'string' || !userId || userId !== userId.trim() || userId.length > 191 ||
        (action !== 'approve' && action !== 'reject')) {
      return badRequest('A valid userId and action are required');
    }
    if (action === 'reject' && (typeof reason !== 'string' || !reason.trim() || reason.length > 191)) {
      return badRequest('A rejection reason of up to 191 characters is required');
    }
    const result = action === 'approve'
      ? await approvePppoeUser(userId, adminId, adminName, request)
      : await rejectPppoeUser(userId, adminId, adminName, reason.trim(), request);
    return receipt({ success: true, ...result });
  } catch (error: unknown) {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'FORBIDDEN') return forbidden();
    if (code === 'NOT_FOUND') return notFound('Registration');
    if (code === 'INVALID_STATE') return conflict('Registration changed or already decided');
    return serverError();
  }
}
