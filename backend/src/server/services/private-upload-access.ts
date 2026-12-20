import type { NextRequest } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission, checkPermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { registrationScope } from '@/server/auth/registration-scope';
import { canAccessPppoeRecord } from '@/server/auth/tenant-scope';
import { legacyTopup } from '@/server/finance/topup-request';
import { canReadRelatedUpload } from './related-upload-access';

const assignment = { id: true, routerId: true, areaId: true } as const;

async function operator(permission: string) {
  const auth = await requirePermission(permission);
  if (!auth.authorized) return null;
  const scope = await resolveSessionOperatorScope(auth.session);
  return !scope.isDenied && scope.userId === auth.userId ? scope : null;
}

async function document(path: string) {
  const scope = await operator('customers.view');
  if (!scope || !(scope.isGlobal || (await checkPermission(scope.userId, 'customers.edit')).authorized)) return false;
  const installation = path.startsWith('/uploads/pppoe-customers/installations/');
  // Resolve globally first to reject conflicting legacy references. Limiting
  // to the requester's branch before detecting duplicates would hide them.
  const owners = await prisma.pppoeUser.findMany({
    where: installation ? { installationPhotos: { array_contains: [path] } } : { idCardPhoto: path },
    select: { ...assignment, idCardPhoto: true, installationPhotos: true }, take: 2,
  });
  const owner = owners[0];
  if (owners.length !== 1 || !canAccessPppoeRecord(scope, owner)) return false;
  return installation ? Array.isArray(owner.installationPhotos) && owner.installationPhotos.includes(path)
    : owner.idCardPhoto === path;
}

async function registration(path: string) {
  const scope = await operator('registrations.view');
  if (scope && (scope.isGlobal || (await checkPermission(scope.userId, 'registrations.approve')).authorized)) {
    const matches = await prisma.registrationRequest.findMany({
      where: { idCardPhoto: path }, select: { id: true, idCardPhoto: true }, take: 2,
    });
    if (matches.length > 1) return false;
    if (matches.length === 1 && matches[0].idCardPhoto === path) {
      return !!await prisma.registrationRequest.findFirst({
        where: { ...registrationScope(scope), id: matches[0].id, idCardPhoto: path }, select: { id: true },
      });
    }
  }
  // Approval copies the photo to the subscriber record. Its editor may
  // open that photo without receiving general access to registration files.
  return document(path);
}

async function topup(path: string) {
  const scope = await operator('invoices.approve');
  if (!scope || !['SUPER_ADMIN', 'FINANCE', 'CUSTOMER_SERVICE'].includes(scope.role)) return false;
  const rows = await prisma.topupRequest.findMany({
    where: { proofPath: path }, take: 2,
    select: { proofPath: true, pppoeUser: { select: assignment } },
  });
  if (rows.length) {
    const row = rows[0];
    return rows.length === 1 && row.proofPath === path && !!row.pppoeUser && canAccessPppoeRecord(scope, row.pppoeUser);
  }
  // Pre-migration proofs live only in the original deposit notes. Use the
  // same strict parser as the approval list, never a substring as authority.
  const historical = await prisma.transaction.findMany({
    where: { type: 'INCOME', category: { name: 'DEPOSIT_REQUEST', type: 'INCOME' },
      id: { startsWith: 'txn-' }, reference: { startsWith: 'TOPUP-' }, notes: { contains: path } },
    include: { category: { select: { name: true, type: true } } }, take: 2,
  });
  if (historical.length !== 1) return false;
  const receipt = legacyTopup(historical[0]);
  if (!receipt || receipt.proofPath !== path) return false;
  const owner = await prisma.pppoeUser.findUnique({ where: { id: receipt.pppoeUserId }, select: assignment });
  return !!owner && owner.id === receipt.pppoeUserId && canAccessPppoeRecord(scope, owner);
}

export async function canReadUpload(request: NextRequest, path: string): Promise<boolean> {
  // These three viewers use NextAuth. Explicit credentials from another
  // portal must not fall through to a previously signed-in staff cookie.
  if (request.headers.has('authorization') &&
      /^\/uploads\/(?:topup-proofs|pppoe-customers|registrations)\//.test(path)) return false;
  if (path.startsWith('/uploads/topup-proofs/')) return topup(path);
  if (path.startsWith('/uploads/pppoe-customers/')) return document(path);
  if (path.startsWith('/uploads/registrations/')) return registration(path);
  return canReadRelatedUpload(request, path);
}
