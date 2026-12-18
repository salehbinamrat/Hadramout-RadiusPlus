/**
 * Network Feature — Zod Schemas
 *
 * @module features/network/schemas
 */

import { z } from 'zod'

export const routerSchema = z.object({
  name: z.string().min(2).max(100),
  nasname: z.string().min(1, 'عنوان جهاز NAS مطلوب'),
  shortname: z.string().min(1),
  ipAddress: z.string().regex(/^(\d{1,3}\.){3}\d{1,3}$/, 'عنوان IP غير صالح'),
  username: z.string().min(1),
  password: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(8728),
  apiPort: z.number().int().min(1).max(65535).default(8729),
  secret: z.string().trim().min(6, 'يجب أن يكون السر المشترك لـ RADIUS من 6 أحرف على الأقل').refine((v) => v !== 'secret123', 'لا يُسمح باستخدام السر الافتراضي الضعيف'),
  ports: z.number().int().default(1812),
  type: z.string().default('mikrotik'),
  isActive: z.boolean().default(true),
  description: z.string().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  vpnClientId: z.string().optional(),
})

export const vpnServerSchema = z.object({
  name: z.string().min(2).max(100),
  host: z.string().min(1),
  username: z.string().min(1),
  password: z.string().min(1),
  apiPort: z.number().int().min(1).max(65535).default(8728),
  subnet: z.string().min(1),
  isActive: z.boolean().default(true),
})

export type RouterInput = z.infer<typeof routerSchema>
export type VpnServerInput = z.infer<typeof vpnServerSchema>
