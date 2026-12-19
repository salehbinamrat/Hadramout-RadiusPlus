import type { invoice, Prisma } from '@prisma/client';

type Terms = Pick<invoice, 'invoiceType' | 'issuedProfileName' | 'additionalFees'>;

function object(value: Prisma.JsonValue | undefined): Prisma.JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}

/** Keep the same fallback as laporan's SQL. A customer's present-day
 * subscription is never evidence of the package printed on an old bill. */
export function issuedPackageName(bill: Terms): string {
  if (bill.invoiceType === 'TOPUP') return 'شحن رصيد';
  if (bill.issuedProfileName) return bill.issuedProfileName;
  if (bill.invoiceType === 'ADDON') {
    const items = object(bill.additionalFees)?.items;
    const change = Array.isArray(items) && object(object(items[0])?.metadata);
    if (change && (change.type === 'package_change' || change.type === 'package_upgrade') &&
        typeof change.newPackageName === 'string' && change.newPackageName.trim()) {
      return change.newPackageName;
    }
  }
  return 'غير مثبت';
}

export function invoiceItemDescription(bill: Terms): string {
  if (bill.invoiceType === 'TOPUP') return 'شحن رصيد';
  const label = bill.invoiceType === 'INSTALLATION' ? 'تركيب' : 'باقة الإنترنت';
  return label + ' - ' + issuedPackageName(bill);
}
