import type { PrismaClient, Prisma } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { formatInTimeZone } from 'date-fns-tz';
import { snapshotVoucherPrices } from '@/server/finance/historical-pricing';
import { VOUCHER_ORDER_TTL_HOURS } from './notifications/voucher-order-templates';

type Buyer = {
  customerName: string; customerPhone: string; customerEmail: string | null;
  profileId: string; quantity: number;
};
export type NewOrder = Buyer & { requestKey?: string; expectedSellingPrice?: number };
export class VoucherOrderError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const include = {
  profile: { select: { name: true, speed: true, validityValue: true, validityUnit: true } },
} as const;
type Order = Prisma.voucherOrderGetPayload<{include: typeof include}>;

function replay(order: Order, input: NewOrder, now: Date) {
  if (order.profileId !== input.profileId || order.quantity !== input.quantity ||
      order.customerName !== input.customerName || order.customerPhone !== input.customerPhone ||
      order.customerEmail !== input.customerEmail ||
      (input.expectedSellingPrice !== undefined && order.snapshotSellingPrice !== input.expectedSellingPrice) ||
      order.status !== 'PENDING' || order.paidAt || !order.paymentLink ||
      +order.createdAt + VOUCHER_ORDER_TTL_HOURS * 3600000 <= +now) {
    throw new VoucherOrderError('تغيّرت بيانات الطلب أو انتهت صلاحيته. راجع طلبك قبل البدء من جديد.', 409);
  }
  return {order, replayed: true};
}

/** The day row and its new order commit together. Cleanup never removes a day.
 * Serialize only orders for the same day. The initial migration seeds all
 * existing days. Also allow a cold start with previously imported orders. */
async function nextNumber(tx: Prisma.TransactionClient, day: string) {
  await tx.$executeRaw`INSERT INTO voucher_order_days (day, last_number) VALUES (${day}, 0)
    ON DUPLICATE KEY UPDATE last_number = last_number`;
  const { lastNumber } = await tx.voucherOrderDay.findUniqueOrThrow({ where: { day } });
  let last = lastNumber;
  if (!last) {
    const [row] = await tx.$queryRaw<{n: bigint | null}[]>`
      SELECT MAX(CAST(SUBSTRING(orderNumber, 14) AS UNSIGNED)) AS n
      FROM voucher_orders WHERE orderNumber LIKE ${'EVC-' + day + '-%'}
      AND orderNumber REGEXP '^EVC-[0-9]{8}-[0-9]{1,19}$'`;
    last = BigInt(row.n ?? 0);
  }
  const next = last + 1n;
  await tx.voucherOrderDay.update({where: {day}, data: {lastNumber: next}});
  // Preserve the three-part reference used by payment callbacks.
  return `EVC-${day}-${String(next).padStart(4, '0')}`;
}

export async function createVoucherOrder(db: PrismaClient, input: NewOrder, baseUrl: string, now = new Date()) {
  const { requestKey, expectedSellingPrice, ...buyer } = input;
  if (requestKey !== undefined && (typeof requestKey !== 'string' || !/^[0-9a-f]{64}$/.test(requestKey))) {
    throw new VoucherOrderError('تعذّر التحقق من رقم محاولة الشراء.', 400);
  }
  if (!Number.isInteger(buyer.quantity) || buyer.quantity < 1 || buyer.quantity > 20) {
    throw new VoucherOrderError('عدد الكروت يجب أن يكون بين 1 و20', 400);
  }
  // Store only a digest, never the browser's random retry key. A visible
  // order ID cannot itself be supplied to recover a payment link.
  const id = requestKey ? 'ev_' + createHash('sha256').update(requestKey).digest('hex') : randomUUID();
  const existing = () => db.voucherOrder.findUnique({ where: { id }, include });
  if (requestKey) {
    const previous = await existing();
    if (previous) return replay(previous, input, now);
  }
  const day = formatInTimeZone(now, 'Asia/Aden', 'yyyyMMdd');
  try {
    return await db.$transaction(async tx => {
      // Read the price under a shared lock, so a pending profile edit cannot
      // change the accepted terms between validation and the snapshot.
      await tx.$queryRaw`SELECT id FROM hotspot_profiles WHERE id = ${buyer.profileId} LOCK IN SHARE MODE`;
      const profile = await tx.hotspotProfile.findUnique({where: {id: buyer.profileId}});
      if (!profile) throw new VoucherOrderError('الباقة غير موجودة.', 404);
      if (!profile.isActive || !profile.eVoucherAccess) throw new VoucherOrderError('الباقة غير متاحة للشراء.', 403);
      if (expectedSellingPrice !== undefined && expectedSellingPrice !== profile.sellingPrice) {
        throw new VoucherOrderError('تغيّر سعر الباقة. اخترها مجددًا بعد مراجعة السعر.', 409);
      }
      const totalAmount = profile.sellingPrice * buyer.quantity;
      if (!Number.isSafeInteger(totalAmount) || totalAmount < 0 || totalAmount > 2147483647) {
        throw new VoucherOrderError('تعذّر احتساب إجمالي الطلب.', 400);
      }
      const orderNumber = await nextNumber(tx, day);
      const paymentToken = randomBytes(32).toString('hex');
      const order = await tx.voucherOrder.create({data: {
        ...buyer, id, orderNumber, totalAmount, ...snapshotVoucherPrices(profile),
        createdAt: now, status: 'PENDING', paymentToken,
        paymentLink: `${baseUrl}/evoucher/pay/${paymentToken}`,
      }, include});
      return {order, replayed: false};
    }, {isolationLevel: 'ReadCommitted', timeout: 15000});
  } catch (e) {
    // A simultaneous retry can race the first read. Its allocation rolled
    // back with the duplicate insert; only the winning request sends a notice.
    if (requestKey && (e as {code?: string})?.code === 'P2002') {
      const previous = await existing();
      if (previous) return replay(previous, input, now);
    }
    throw e;
  }
}
