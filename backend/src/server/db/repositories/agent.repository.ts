import 'server-only'
/**
 * Agent Repository — Data Access Layer
 *
 * Thin wrapper around Prisma calls for the `agent`, `agentSale`, `agentDeposit` models.
 *
 * @module server/db/repositories/agent
 */

import { Prisma } from '@prisma/client'
import { prisma } from '@/server/db/client'

export const agentRepository = {
  findById(id: string, include?: Prisma.agentInclude) {
    return prisma.agent.findUnique({ where: { id }, include })
  },

  findByPhone(phone: string) {
    return prisma.agent.findUnique({ where: { phone } })
  },

  findAll(includeInactive = false) {
    return prisma.agent.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: { name: 'asc' },
    })
  },

  findActive() {
    return prisma.agent.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    })
  },

  create(data: Prisma.agentCreateInput) {
    return prisma.agent.create({ data })
  },

  update(id: string, data: Prisma.agentUpdateInput) {
    return prisma.agent.update({ where: { id }, data })
  },

  adjustBalance(id: string, delta: number) {
    return prisma.agent.update({
      where: { id },
      data: { balance: { increment: delta } },
    })
  },

  deleteUnused(id: string, routerId: string | null) {
    return prisma.$transaction(async tx => {
      // Serialize with issuance and FK inserts before checking cascade targets.
      await tx.$queryRaw`SELECT id FROM agents WHERE id = ${id} FOR UPDATE`
      // Keep the self-reference out of the DELETE subquery. The parent lock
      // also serializes new child links until the transaction commits.
      if (await tx.agent.count({ where: { parentAgentId: id } })) return { count: 0 }
      return tx.agent.deleteMany({
        where: {
          id, routerId, balance: 0, creditUsed: 0, creditReserved:0, balanceReserved:0,
          vouchers: { none: {} }, sales: { none: {} }, deposits: { none: {} },
        },
      })
    })
  },

  // ----- Deposits -----
  findDeposits(agentId: string) {
    return prisma.agentDeposit.findMany({
      where: { agentId },
      orderBy: { createdAt: 'desc' },
    })
  },

  createDeposit(data: Prisma.agentDepositCreateInput) {
    return prisma.agentDeposit.create({ data })
  },

  // ----- Sales -----
  findSales(agentId: string, from?: Date, to?: Date) {
    return prisma.agentSale.findMany({
      where: {
        agentId,
        ...(from && to && { createdAt: { gte: from, lte: to } }),
      },
      orderBy: { createdAt: 'desc' },
    })
  },
}
