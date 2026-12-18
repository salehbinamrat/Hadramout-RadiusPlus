import { NextRequest, NextResponse } from 'next/server';
import { runAgentSales } from '@/server/cron/additional-jobs';

/**
 * POST /api/agent/record-sales
 * Record agent sales for vouchers that became ACTIVE
 * Should be called by cron job or after voucher activation
 * Protected by CRON_API_KEY — only callable by internal cron
 */
export async function POST(request: NextRequest) {
  try {
    // Verify internal cron API key
    const cronKey = request.headers.get('x-cron-key');
    const expectedKey = process.env.CRON_API_KEY;
    if (!expectedKey || cronKey !== expectedKey) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const result = await runAgentSales();
    return NextResponse.json({ success: !result.errors.length, ...result }, { status: result.errors.length ? 503 : 200 });
  } catch {
    return NextResponse.json({ error: 'تعذر تسجيل المبيعات' }, { status: 503 });
  }
}
