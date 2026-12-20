/**
 * Agents Feature — Zod Schemas
 *
 * @module features/agents/schemas
 */

import { z } from 'zod'

const voucherTypeSchema = z
  .enum(['username_only', 'username-only', 'same', 'different'])
  .default('same')
  .transform((v) => (v === 'username-only' ? 'username_only' : v))

export const createAgentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(2).max(100),
  phone: z.string().min(8).max(20).regex(/^[0-9+]+$/, 'رقم الهاتف غير صالح'),
  email: z.string().email().optional().or(z.literal('')),
  address: z.string().optional(),
  routerId: z.string().optional(),
  minBalance: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
})

export const updateAgentSchema = createAgentSchema.partial().omit({ id: true })

export const agentDepositSchema = z.object({
  agentId: z.string().min(1),
  amount: z.number().int().min(1),
  notes: z.string().max(500).optional(),
  method: z.string().optional(),
})

export const agentDepositCreateSchema = z.object({
  agentId: z.string().min(1),
  amount: z.number().int().min(1, 'الحد الأدنى لمبلغ الإيداع غير صالح'),
  gateway: z.string().min(1),
  paymentMethod: z.string().optional(),
})

export const agentQuoteQuerySchema = z.object({
  payment: z.enum(['PREPAID','CREDIT']).default('PREPAID'),
  profileId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(500),
})

// One reviewed price document for web and Flutter. The server recomputes
// all amounts under row locks before it posts any debit.
export const agentVoucherQuoteSchema = z.object({
  id: z.string().uuid(),
  agentId: z.string().min(1),
  routerId: z.string().min(1),
  profileId: z.string().min(1),
  profileName: z.string(),
  version: z.string(),
  quantity: z.number().int().min(1).max(500),
  sellingPrice: z.number().int().nonnegative(),
  costPrice: z.number().int().nonnegative(),
  margin: z.number().int(),
  resellerFee: z.number().int().nonnegative(),
  totalCost: z.number().int().nonnegative(),
  balance: z.number().int(),
  minBalance: z.number().int().nonnegative(),
  remaining: z.number().int(),
  deficit: z.number().int().nonnegative(),
  eligible: z.boolean(),
  accrualPoint:z.enum(['ASSIGNMENT','SALE','ACTIVATION']).optional(),
  credit: z.object({
    reserved:z.number().int().nonnegative().optional(),
    limit: z.number().int().nonnegative(), used: z.number().int().nonnegative(),
    after: z.number().int().nonnegative(),
  }).optional(),
  commissionBps: z.number().int().min(0).max(10000).optional(),
  allocation: z.object({
    own: z.number().int().nonnegative(), parent: z.number().int().nonnegative(),
    principal: z.number().int().nonnegative(),
  }).optional(),
})

export const generateVoucherSchema = z.object({
  agentId: z.string().min(1),
  profileId: z.string().min(1),
  quantity: z.number().int().min(1).max(500).default(1),
  codeLength: z.number().int().min(4).max(32).default(6),
  codeType: z.enum(['alpha-upper', 'alpha-lower', 'alpha-mixed', 'numeric', 'alphanumeric-upper', 'alphanumeric-lower', 'alphanumeric-mixed']).default('alpha-upper'),
  prefix: z.string().max(10).regex(/^[A-Za-z0-9_-]*$/, 'البادئة تحتوي على رموز غير مسموح بها').default(''),
  voucherType: voucherTypeSchema,
  quote: agentVoucherQuoteSchema.optional(),
})

export const agentListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().optional(),
  isActive: z.coerce.boolean().optional(),
  routerId: z.string().optional(),
})

export type CreateAgentInput = z.infer<typeof createAgentSchema>
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>
export type AgentDepositInput = z.infer<typeof agentDepositSchema>
export type AgentListQuery = z.infer<typeof agentListQuerySchema>
