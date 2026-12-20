export interface InvoiceSubscriber {
  id: string;
  username: string;
  name: string;
  status: string;
  profile: { name: string } | null;
}

export interface SubscriberInvoicePreview {
  userId: string;
  username: string;
  name: string;
  profileName: string;
  targetMonth: string;
  amount: number;
  dueDate: string;
  token: string;
}

function eligibleSubscriber(user: InvoiceSubscriber) {
  return typeof user.id === 'string' && !!user.id && user.id.length <= 191 && user.id.trim() === user.id &&
    (user.status === 'active' || user.status === 'isolated');
}

export function canInvoiceSubscriber(routeId: string, user: InvoiceSubscriber, authorized: boolean) {
  return authorized && user.id === routeId && eligibleSubscriber(user);
}

export function validInvoiceMonth(value: string) {
  return typeof value === 'string' && /^(20\d\d|2100)-(0[1-9]|1[0-2])$/.test(value);
}

export function checkedPreview(
  user: InvoiceSubscriber, month: string, quote?: SubscriberInvoicePreview,
): SubscriberInvoicePreview {
  if (!quote || quote.userId !== user.id || quote.username !== user.username || quote.name !== user.name ||
      !validInvoiceMonth(month) || quote.targetMonth !== month ||
      typeof quote.profileName !== 'string' || !quote.profileName.trim() || quote.profileName !== user.profile?.name ||
      !Number.isSafeInteger(quote.amount) || quote.amount < 0 || quote.amount > 2147483647 ||
      typeof quote.dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(quote.dueDate) ||
      !Number.isFinite(Date.parse(quote.dueDate)) ||
      typeof quote.token !== 'string' || !/^[a-f0-9]{64}$/.test(quote.token)) {
    throw new Error('تعذّر التحقق من بيانات الفاتورة. حدّث بيانات المشترك ثم أعد المعاينة.');
  }
  return quote;
}

// Build the body from the selected record. Never pass through fields supplied by a preview.
export function subscriberInvoiceBody(user: InvoiceSubscriber, month: string, quote: SubscriberInvoicePreview | null) {
  if (!eligibleSubscriber(user) || !validInvoiceMonth(month)) {
    throw new Error('تحقّق من المشترك وشهر الفوترة.');
  }
  // Legacy handlers ignore preview fields and require scope. Omitting scope
  // makes them reject both requests instead of issuing during preview.
  const target = { userId: user.id, targetMonth: month };
  return quote === null
    ? { ...target, preview: true }
    : { ...target, previewToken: checkedPreview(user, month, quote).token, skipExisting: true, sendWa: false };
}

export function issuedOneInvoice(result: {
  success?: boolean; generated?: number; skipped?: number; notDue?: number; errors?: unknown[];
} | null) {
  return result?.success === true && result.generated === 1 && result.skipped === 0 &&
    result.notDue === 0 && Array.isArray(result.errors) && result.errors.length === 0;
}
