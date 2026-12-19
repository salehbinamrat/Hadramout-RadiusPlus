import { NextRequest, NextResponse } from 'next/server';
import { getRenewalStatus, issueRenewal, renewalSession } from '@/server/finance/renewal-quote';
import { notifyRenewal, renewalResponse } from '@/server/finance/renewal-notifications';

const unauthorized = () => NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

export async function POST(request: NextRequest) {
  try {
    const session = await renewalSession(request.headers);
    if (!session) return unauthorized();
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        (body.newProfileId && body.profileId && body.newProfileId !== body.profileId)) {
      return NextResponse.json({ success: false, error: 'حدّث تطبيقك وراجع عرض التجديد.' }, { status: 400 });
    }
    const result = await issueRenewal(session.userId, {
      kind: 'customer', quoteVersion: body.quoteVersion, profileId: body.newProfileId ?? body.profileId,
    });
    if (!result.ok) return NextResponse.json(
      { success: false, error: result.error, invoice: result.invoice }, { status: result.code },
    );
    await notifyRenewal(result);
    return NextResponse.json(renewalResponse(result));
  } catch (error) {
    console.error('Customer renewal error', error);
    return NextResponse.json({ success: false, error: 'تعذر إصدار فاتورة التجديد.' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await renewalSession(request.headers);
    if (!session) return unauthorized();
    const status = await getRenewalStatus(session.userId);
    if (!status) return NextResponse.json({ success: false, error: 'المشترك غير متاح.' }, { status: 404 });
    return NextResponse.json({ success: true, ...status }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Check renewal error', error);
    return NextResponse.json({ success: false, error: 'تعذر التحقق من أهلية التجديد.' }, { status: 500 });
  }
}
