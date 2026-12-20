import { distributionAccess, parentSelection, tree } from './agent-distribution';
import 'server-only'
import { SignJWT, jwtVerify } from 'jose';
import { prisma } from '@/server/db/client';

export type AgentJwtPayload = {
  agentId: string;
  phone: string;
  sessionVersion: number;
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
export async function signAgentToken(agentId: string, phone: string, sessionVersion: number = 0): Promise<string> {
  return new SignJWT({ agentId, phone, sessionVersion })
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
export async function verifyAgentToken(token: string): Promise<AgentJwtPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret());
    const { agentId, phone, sessionVersion } = payload as Record<string, unknown>;
    if (typeof agentId !== 'string' || typeof phone !== 'string') return null;

    const tokenSessionVersion = typeof sessionVersion === 'number' ? sessionVersion : 0;

    try {
      const agent = await prisma.agent.findUnique({
        where: { id: agentId },
        select: { sessionVersion: true, ...parentSelection, ...tree },
      });

      // Agent deleted or deactivated → token invalid
      if (!agent || !agent.isActive || !distributionAccess(agent).active) return null;

      // Session version mismatch → token revoked
      if (agent.sessionVersion !== tokenSessionVersion) return null;
    } catch (dbError) {
      // Fail-Closed: never allow token acceptance when revocation state cannot be verified
      console.error(
        '[agent-jwt] Fail-closed: database verification failed for agent session:',
        dbError instanceof Error ? dbError.message : 'unknown error',
      );
      return null;
    }

    return { agentId, phone, sessionVersion: tokenSessionVersion };
  } catch {
    return null;
  }
}

/**
 * Invalidate all existing JWT tokens for an agent.
 * Called on: logout, disable, force logout, password change.
 * Simply increments the sessionVersion in the database.
 */
export async function revokeAgentSession(agentId: string): Promise<void> {
  await prisma.agent.update({
    where: { id: agentId },
    data: {
      sessionVersion: { increment: 1 },
    },
  });
}
