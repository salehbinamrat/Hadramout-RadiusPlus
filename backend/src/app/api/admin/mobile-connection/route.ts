import { NextRequest, NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { requirePermission } from '@/server/middleware/api-auth';
import { mobilePairingPayload } from '@/lib/mobile-connection';
export async function POST(request: NextRequest) {
  const auth = await requirePermission('settings.view');
  if (!auth.authorized) return auth.response;
  try {
    const body = await request.json();
    const payload = mobilePairingPayload(body?.origin);
    if (!payload) return NextResponse.json({ error: 'أدخل عنوان HTTPS صالحًا دون مسار أو بيانات دخول.' }, { status: 400 });
    // No network request to the entered origin; no credentials in QR.
    const qr = await QRCode.toDataURL(payload, { width: 280, margin: 2, errorCorrectionLevel: 'M' });
    return NextResponse.json({ payload, qr }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return NextResponse.json({ error: 'تعذر إنشاء رمز الربط.' }, { status: 400 }); }
}
