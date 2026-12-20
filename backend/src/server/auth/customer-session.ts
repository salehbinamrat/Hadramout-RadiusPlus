import 'server-only'
import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';

const bearer = (request: Request) => request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];

export async function getCustomerSessionFromRequest(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  const session = await prisma.customerSession.findFirst({
    where: { token, verified: true, expiresAt: { gt: new Date() } },
    select: { userId: true, token: true },
  });
  // The database collation may return a case-insensitive match.
  return session?.token === token ? session : null;
}

export async function getCustomerUserFromRequest(request: Request) {
  const session = await getCustomerSessionFromRequest(request);
  if (!session) return null;
  const user = await prisma.pppoeUser.findUnique({
    where: { id: session.userId },
    select: { id: true },
  });
  return user?.id === session.userId ? user : null;
}

// A file upload or form parse can outlive the login. Check again at the
// point of mutation, serializing with deletion and reassignment of the token.
export async function lockCustomerSession(tx: Prisma.TransactionClient, request: Request, userId: string) {
  const token = bearer(request);
  if (!token) return false;
  const [row] = await tx.$queryRaw<{ token: string; userId: string }[]>`
    SELECT token, userId FROM customer_sessions
    WHERE token = ${token} AND verified = 1 AND expiresAt > ${new Date()}
    LOCK IN SHARE MODE`;
  return row?.token === token && row.userId === userId;
}
