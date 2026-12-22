import { NextRequest, NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { requirePermission } from '@/server/middleware/api-auth';
import { mobilePairingPayload } from '@/lib/mobile-connection';
export async function POST(request: NextRequest) {
  const auth = await requirePermission('settings.view');
  if (!auth.authorized) return auth.response;
  try {
    const body = await request.json();
    if (body?.local !== undefined && typeof body.local !== 'boolean') {
      return NextResponse.json({ error: 'طريقة الربط غير صالحة.' }, { status: 400 });
    }
    let payload = mobilePairingPayload(body?.origin, body?.role);
    if (!payload) return NextResponse.json({ error: 'أدخل عنوان HTTPS أو رابط البوابة المطابق للتطبيق دون بيانات دخول.' }, { status: 400 });
    if (body.local === true) {
      try {
        const { localPairing } = await import('@/server/network/mobile-pairing');
        payload = await localPairing(payload);
      } catch {
        return NextResponse.json({ error: 'لم تُجهّز شهادة الربط لهذا العنوان أو انتهت صلاحيتها. راجع خطوات الربط المحلي على الجهاز.' }, { status: 409 });
      }
    }
    // No network request to the entered origin; no credentials in QR.
    const qr = await QRCode.toDataURL(payload, { width: body.local === true ? 650 : 300, margin: 4, errorCorrectionLevel: 'M' });
    return NextResponse.json({ payload, qr }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return NextResponse.json({ error: 'تعذر إنشاء رمز الربط.' }, { status: 400 }); }
}
