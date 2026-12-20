import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { listTopups } from '@/server/finance/review-topup';
import { reviewer } from './review';

export async function GET() {
  try {
    const auth = await reviewer();
    if (auth.response) return auth.response;
    const requests = await listTopups(prisma, auth.scope);
    return NextResponse.json({ success: true, requests }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    console.error('Get top-up requests failed');
    return NextResponse.json({ error: 'تعذّر تحميل طلبات الشحن.' }, { status: 500 });
  }
}
