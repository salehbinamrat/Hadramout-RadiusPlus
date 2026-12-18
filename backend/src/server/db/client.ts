/**
 * Prisma Client Singleton — Hadramout RADIUS
 *
 * Single instance of PrismaClient used across server-side code.
 */

import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  processGuardsRegistered: boolean | undefined
}

export const prisma = globalForPrisma.prisma ?? (new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  // Omit SNMP write community from default results so no route accidentally exposes it.
  omit: { networkOLT: { snmpWriteCommunity: true } },
}) as unknown as PrismaClient)

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

/**
 * Only filter the known non-fatal node-routeros '!empty' / 'UNKNOWNREPLY' socket quirk.
 * Genuine fatal uncaught exceptions are logged and trigger a clean process exit so
 * PM2/systemd can restart a healthy worker instead of continuing in corrupted memory state.
 */
export function isKnownRouterOsEmptyReplyError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const err = error as { errno?: unknown; message?: unknown }
  const msg = String(err.message || '')
  return (
    err.errno === 'UNKNOWNREPLY' ||
    msg.includes('!empty') ||
    msg.includes('unknown reply')
  )
}

if (!globalForPrisma.processGuardsRegistered) {
  process.on('uncaughtException', (error) => {
    if (isKnownRouterOsEmptyReplyError(error)) {
      console.warn('[Process] Ignored known node-routeros !empty reply error')
      return
    }
    console.error('[Process] Fatal uncaughtException — exiting for clean supervisor restart:', error)
    process.exit(1)
  })

  process.on('unhandledRejection', (reason) => {
    if (isKnownRouterOsEmptyReplyError(reason)) {
      console.warn('[Process] Ignored known node-routeros !empty rejection')
      return
    }
    console.error('[Process] unhandledRejection:', reason)
  })

  globalForPrisma.processGuardsRegistered = true
}
