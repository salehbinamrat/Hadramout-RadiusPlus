import { z } from 'zod';

// The user and technician email columns are nullable VARCHAR(191).
// Omission leaves an edit untouched. An explicit blank clears the address.
export const accountEmail = z.preprocess(
  value => typeof value === 'string' ? value.trim() || null : value,
  z.email().max(191).nullish(),
);

export const INVALID_ACCOUNT_EMAIL = 'أدخل بريدًا إلكترونيًا صحيحًا أو اترك الحقل فارغًا.';

// MariaDB reports the index name, while other Prisma adapters report a field list.
export function isDuplicateAdminEmail(error: unknown): boolean {
  const err = error as { code?: string; meta?: { target?: unknown } } | null;
  const target = err?.meta?.target;
  return err?.code === 'P2002' && (
    target === 'admin_users_email_key' || target === 'email' ||
    (Array.isArray(target) && target.length === 1 && target[0] === 'email')
  );
}
