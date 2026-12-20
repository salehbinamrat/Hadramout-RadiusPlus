import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { packagePrice } from '@/server/finance/package-price';

export async function GET() {
  try {
    const profiles = await prisma.pppoeProfile.findMany({
      where: {
        isActive: true,
        hiddenFromPublic: false,
      },
      select: {
        id: true,
        name: true,
        downloadSpeed: true,
        uploadSpeed: true,
        price: true,
        description: true,
        ppnActive: true,
        ppnRate: true,
      },
      orderBy: {
        price: 'asc'
      }
    });

    return NextResponse.json({
      success: true,
      // Keep price as the pre-tax catalogue value for legacy comparisons.
      profiles: profiles.flatMap(({ ppnActive, ppnRate, ...p }) => {
        const quote = packagePrice({ price: p.price, ppnActive, ppnRate });
        return quote ? [{ ...p, ppnRate: quote.taxRate, taxAmount: quote.taxAmount, displayPrice: quote.amount }] : [];
      }),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Get profiles error:', error);
    return NextResponse.json(
      { success: false, error: 'تعذر تحميل باقات الاشتراك' },
      { status: 500 }
    );
  }
}
