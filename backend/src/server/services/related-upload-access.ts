import 'server-only';
import type { NextRequest } from 'next/server';
import { prisma } from '@/server/db/client';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { verifyAgentToken } from '@/server/auth/agent-jwt';
import { verifyTechnician } from '@/server/auth/technician-auth';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessPppoeRecord, canAccessRouter } from '@/server/auth/tenant-scope';
import { manualDepositScope } from '@/server/auth/agent-deposit-scope';
import { canReadTechnicianTicket } from '@/lib/technician-ticket-read';
import { parseAttachmentInput } from '@/lib/ticket-attachments';

type Owner = { type: 'customer' | 'agent'; id: string };

async function bearerOwner(req: NextRequest): Promise<Owner | null> {
  const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return null;
  const agent = await verifyAgentToken(token);
  if (agent) return { type: 'agent', id: agent.agentId };
  const session = await prisma.customerSession.findFirst({
    where: { token, verified: true, expiresAt: { gt: new Date() } },
    select: { token: true, userId: true },
  });
  // MariaDB text comparisons can be case-insensitive.
  if (!session || session.token !== token) return null;
  return { type: 'customer', id: session.userId };
}

async function staffScope(permission: string) {
  const auth = await requirePermission(permission);
  if (!auth.authorized) return null;
  const scope = await resolveSessionOperatorScope(auth.session);
  return !scope.isDenied && scope.userId === auth.userId ? scope : null;
}

async function readReceipt(path: string, owner: Owner | null) {
  const admin = owner ? null : await staffScope('invoices.view');
  const deposits = !owner && path.startsWith('/uploads/payment-proofs/')
    ? await staffScope('invoices.approve') : null;
  if (!owner && !admin && !deposits) return false;

  // Never choose one account from an ambiguous legacy reference. Check both
  // stores even if this actor is only allowed to access one of them.
  const [payments, requests] = await prisma.$transaction([
    prisma.manualPayment.findMany({
      where: { receiptImage: path }, take: 2,
      select: { receiptImage: true, userId: true, invoice: { select: { userId: true } },
        user: { select: { id: true, areaId: true, routerId: true } } },
    }),
    prisma.agentDeposit.findMany({
      where: { receiptImage: path }, take: 2,
      select: { receiptImage: true, paymentGateway: true, agentId: true, agent: { select: { routerId: true } } },
    }),
  ], { isolationLevel: 'RepeatableRead' });
  if (payments.length + requests.length !== 1) return false;
  const payment = payments[0];
  if (payment) {
    if (payment.receiptImage !== path || payment.userId !== payment.invoice.userId ||
        payment.user.id !== payment.userId) return false;
    if (owner) return owner.type === 'customer' && owner.id === payment.userId;
    return !!admin && canAccessPppoeRecord(admin, payment.user);
  }

  const deposit = requests[0];
  if (deposit.receiptImage !== path || deposit.paymentGateway !== 'manual' ||
      !path.startsWith('/uploads/payment-proofs/')) return false;
  if (owner) return owner.type === 'agent' && owner.id === deposit.agentId;
  return !!deposits && !!manualDepositScope(deposits) && canAccessRouter(deposits, deposit.agent.routerId);
}

async function readTicket(req: NextRequest, path: string, owner: Owner | null) {
  // The general admin ticket API is disabled. Keep the same assignment
  // checks as the technician conversation, including dispatch changes.
  const tech = owner ? null : await verifyTechnician(req);
  if (!owner && !tech) return false;
  const contains = { attachments: { contains: path } };
  const rows = await prisma.$transaction(tx => tx.ticket.findMany({
    where: { OR: [contains, { messages: { some: contains } }] }, take: 2,
    select: {
      customerId: true, customerEmail: true, assignedToId: true, assignedToType: true,
      targetTechnicianIds: true, attachments: true,
      messages: { where: contains, take: 2, select: { attachments: true, isInternal: true } },
    },
  }), { isolationLevel: 'RepeatableRead' });
  if (rows.length !== 1) return false;
  const ticket = rows[0];
  const onTicket = parseAttachmentInput(ticket.attachments)?.includes(path);
  // Never let a partial filename, or a reference repeated in both a private
  // and a public message, grant access to an internal note.
  if ((onTicket ? 1 : 0) + ticket.messages.length !== 1) return false;
  const message = ticket.messages[0];
  if (message && !parseAttachmentInput(message.attachments)?.includes(path)) return false;
  if (tech) return canReadTechnicianTicket(ticket, tech.id);
  if (message?.isInternal) return false;
  if (owner?.type === 'agent') return !ticket.customerId && ticket.customerEmail === 'agent:' + owner.id;
  return !!owner && ticket.customerId === owner.id;
}

/** The caller validates the canonical path, format and file location.
 * Explicit bearer credentials never fall back to a different portal cookie. */
export async function canReadRelatedUpload(req: NextRequest, path: string): Promise<boolean> {
  const directory = path.split('/')[2];
  if (req.headers.has('x-hadramout-agent')) {
    if (directory !== 'tickets' && directory !== 'payment-proofs') return false;
    const auth = await requireAgentAuth(req);
    if (!auth.authorized) return false;
    const agent = { type: 'agent' as const, id: auth.agentId };
    return directory === 'tickets' ? readTicket(req, path, agent) : readReceipt(path, agent);
  }
  if (directory === 'face-ref' && !req.headers.has('authorization')) {
    // Clock-in/out and employee self-service are disabled. The staff profile
    // screen still has a reference photo, without a reliable branch field.
    const scope = await staffScope('attendance.view');
    if (!scope?.isGlobal) return false;
    const refs = await prisma.employee.findMany({
      where: { faceRefPhoto: path }, select: { faceRefPhoto: true }, take: 2,
    });
    return refs.length === 1 && refs[0].faceRefPhoto === path;
  }
  if (!['payments', 'payment-proofs', 'tickets'].includes(directory)) return false;
  const bearer = req.headers.has('authorization');
  const owner = bearer ? await bearerOwner(req) : null;
  if (bearer && !owner) return false;
  return directory === 'tickets' ? readTicket(req, path, owner) : readReceipt(path, owner);
}
