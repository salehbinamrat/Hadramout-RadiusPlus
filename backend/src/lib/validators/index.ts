/**
 * Shared Zod Base Types & Validators
 *
 * Common reusable Zod schemas used across multiple features.
 * Import from here to stay consistent across the codebase.
 *
 * @module lib/validators
 */

import { z } from 'zod'

// ----- Primitives -----
export const idSchema = z.string().min(1, 'المعرّف مطلوب')

export const phoneSchema = z
  .string()
  .min(8, 'رقم الهاتف يجب أن يكون 8 أرقام على الأقل')
  .max(20, 'رقم الهاتف طويل جداً')
  .regex(/^[0-9+]+$/, 'رقم الهاتف يجب أن يحتوي على أرقام وعلامة + فقط')

export const emailSchema = z.string().email('البريد الإلكتروني غير صالح').optional().or(z.literal(''))

export const passwordSchema = z.string().min(6, 'كلمة المرور يجب أن تكون 6 أحرف على الأقل').max(64, 'كلمة المرور طويلة جدًا')

export const dateRangeSchema = z.object({
  from: z.string().datetime().or(z.date()),
  to: z.string().datetime().or(z.date()),
})

// ----- Pagination -----
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(20),
})

// ----- Common search -----
export const searchQuerySchema = paginationSchema.extend({
  search: z.string().optional(),
})

// ----- Helpers -----
/** Strip empty string values → undefined (useful for optional fields) */
export function emptyStringToUndefined<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((val) => (val === '' ? undefined : val), schema)
}

export type PaginationParams = z.infer<typeof paginationSchema>
export type DateRangeParams = z.infer<typeof dateRangeSchema>
export type SearchQueryParams = z.infer<typeof searchQuerySchema>
