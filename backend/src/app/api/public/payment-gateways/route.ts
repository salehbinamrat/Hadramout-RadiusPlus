import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { YEMEN_PAYMENT_PROVIDERS } from '@/server/finance/yemen-payments';

const DISABLED_INDONESIAN_PROVIDERS = new Set(['midtrans', 'xendit', 'duitku', 'tripay', 'qris_own']);

export async function GET() {
  try {
    const rawGateways = await prisma.paymentGateway.findMany({
      where: {
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        provider: true,
        isActive: true,
      },
      orderBy: {
        name: 'asc',
      },
    });

    // Exclude unapproved Indonesian payment gateways from active Yemen checkout flows
    const gateways = rawGateways.filter(
      (g) => !DISABLED_INDONESIAN_PROVIDERS.has((g.provider || '').toLowerCase()),
    );

    return NextResponse.json({
      success: true,
      gateways,
      yemenProviders: YEMEN_PAYMENT_PROVIDERS,
    });
  } catch (error) {
    console.error('Get payment gateways error:', error);
    return NextResponse.json(
      { success: false, error: 'تعذر تحميل وسائل الدفع المعتمدة' },
      { status: 500 },
    );
  }
}
