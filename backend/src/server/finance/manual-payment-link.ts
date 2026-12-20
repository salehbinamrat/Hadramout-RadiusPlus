import 'server-only';
import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};
const failure = (status: number) => NextResponse.json(
  { success: false, error: 'تعذّر فتح رابط الدفع. راجع فواتيرك من حساب المشترك.' },
  { status, headers },
);

/** Both legacy links lead to the signed-in customer's invoice screen.
 * A link only resolves the invoice id. Neither a token nor a printed invoice
 * number authorizes access to customer, bank or proof details. */
export async function manualPaymentLink(token: string | null, legacyPath = false) {
  if (!token || !/^[A-Za-z0-9_-]{1,128}$/.test(token)) return failure(400);
  try {
    const row = await prisma.invoice.findUnique({
      where: { paymentToken: token },
      select: { id: true, paymentToken: true, status: true, amount: true },
    });
    if (!row || row.paymentToken !== token) return failure(404);
    if (row.status === 'PAID') return failure(400);
    if (row.status === 'CANCELLED' || row.amount <= 0) return failure(409);
    const invoice = { id: row.id };
    return NextResponse.json(legacyPath ? { success: true, invoice } : { success: true, data: { invoice } }, { headers });
  } catch {
    return failure(500);
  }
}
