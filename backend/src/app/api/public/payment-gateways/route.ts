import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { customerGateways } from '@/server/finance/customer-gateways';
import { YEMEN_PAYMENT_PROVIDERS } from '@/server/finance/yemen-payments';

export async function GET() {
  try {
    const gateways = await customerGateways(prisma);
    return NextResponse.json({
      success: true,
      gateways,
      yemenProviders: YEMEN_PAYMENT_PROVIDERS,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Get payment gateways error:', error);
    return NextResponse.json(
      { success: false, error: 'تعذر تحميل وسائل الدفع المعتمدة' },
      { status: 500 },
    );
  }
}
