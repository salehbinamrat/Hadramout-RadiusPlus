import type { NextRequest } from 'next/server';
import { manualPaymentLink } from '@/server/finance/manual-payment-link';

export async function GET(request: NextRequest) {
  const tokens = new URL(request.url).searchParams.getAll('token');
  return manualPaymentLink(tokens.length === 1 ? tokens[0] : null);
}
