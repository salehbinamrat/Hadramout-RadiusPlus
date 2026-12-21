import { distributionAccess, parentSelection, tree } from './agent-distribution';
import 'server-only'
import { randomUUID } from 'node:crypto';
import { detachAgentDevices } from './agent-devices';
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { prisma } from '@/server/db/client';

export type AgentJwtPayload = {
  agentId: string;
  phone: string;
  sessionVersion: number;
  binding?: string;
};

function getSecret(): Uint8Array {
  const secret = process.env.AGENT_JWT_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('Set AGENT_JWT_SECRET or NEXTAUTH_SECRET to at least 32 characters.');
  }
  return new TextEncoder().encode(secret);
}

/**
 * Sign an agent JWT token.
 * Includes sessionVersion for revocation — if the agent's sessionVersion
 * in the database is incremented (logout, disable, password change),
 * the token becomes invalid.
 */
export async function signAgentToken(agentId: string, phone: string, sessionVersion = 0, web = false): Promise<string> {
  const jwt = new SignJWT({ agentId, phone, sessionVersion });
  if (web) jwt.setAudience('agent-portal').setJti(randomUUID());
  return jwt
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('7d')
    .setIssuedAt()
    .sign(getSecret());
}

/**
 * Verify an agent JWT token.
 * Checks both the signature AND the sessionVersion against the database.
 * Fail-Closed: if the database lookup fails for any reason, access is denied
 * so revoked or deactivated agents can never bypass revocation checks.
 */
export async function verifyAgentToken(token: string, web = false): Promise<AgentJwtPayload | null> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, getSecret(), {
      algorithms: ['HS256'], requiredClaims: ['iat', 'exp'], maxTokenAge: '7d',
      ...(web ? { audience: 'agent-portal' } : {}),
    }));
  } catch {
    return null;
  }
  // Preserve the signed native format, never interchange a cookie and a bearer.
  if (web ? payload.aud !== 'agent-portal' || !payload.jti : payload.aud !== undefined) return null;
  const { agentId, phone, sessionVersion } = payload as Record<string, unknown>;
  if (typeof agentId !== 'string' || typeof phone !== 'string') return null;

  if (typeof sessionVersion !== 'number' || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0) return null;

  // A failed database lookup must deny access without falsely confirming logout.
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { phone: true, sessionVersion: true, ...parentSelection, ...tree },
  });
  if (!agent || !agent.isActive || !distributionAccess(agent).active || agent.id !== agentId ||
      agent.phone !== phone || agent.sessionVersion !== sessionVersion) return null;

  return { agentId, phone, sessionVersion, ...(web ? { binding: payload.jti } : {}) };
}

// Compare-and-swap: a delayed duplicate logout must never revoke a later login.
export async function revokeAgentSession(agentId: string, sessionVersion: number) {
  return prisma.$transaction(async tx => {
    const result = await tx.agent.updateMany({
      where: { id: agentId, sessionVersion }, data: { sessionVersion: { increment: 1 } },
    });
    if (result.count !== 1) return false;
    await detachAgentDevices(tx, agentId);
    return true;
  });
}
