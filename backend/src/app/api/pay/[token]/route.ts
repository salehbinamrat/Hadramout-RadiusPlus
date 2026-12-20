import type { NextRequest } from 'next/server';
import { manualPaymentLink } from '@/server/finance/manual-payment-link';

export async function GET(_request: NextRequest, context: { params: Promise<{ token: string }> }) {
  return manualPaymentLink((await context.params).token, true);
}
