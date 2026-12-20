import { isSecureRequest } from '@/server/auth/portal-cookie';
import { NextRequest, NextResponse } from 'next/server';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { getUploadDir } from '@/lib/upload-dir';
import { claimedFilename } from '@/server/services/upload-claim';
import { readMobilePhoto } from '@/server/services/mobile-photo-upload';
import { rateLimit } from '@/server/middleware/rate-limit';

const limit = 3 * 1024 * 1024;
const invalid = (status = 400) => NextResponse.json(
  { success: false, error: 'أرفق صورة هوية JPG أو PNG أو WebP صالحة لا تتجاوز 3 ميجابايت.' }, { status },
);

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const limited = await rateLimit(request, { max: 10, windowMs: 60000 });
    if (limited) return NextResponse.json({ success: false, error: 'طلبات كثيرة. حاول بعد دقيقة.' }, { status: 429 });
    if (Number(request.headers.get('content-length')) > limit + 65536) return invalid(413);
    const form = await request.formData().catch(() => null);
    const input = form?.get('file');
    if (!form || !input || typeof input === 'string' || input.size > limit) return invalid();
    form.set('type', 'idCard');
    const photo = await readMobilePhoto(form, 'admin');
    if ('error' in photo || photo.data.length > limit) return invalid();

    const ticket = randomBytes(24).toString('hex');
    const filename = claimedFilename('registration:' + ticket, 'registrations', photo.extension);
    await writeFile(join(getUploadDir('registrations'), filename), photo.data, { flag: 'wx', mode: 0o600 });
    const response = NextResponse.json({ success: true, url: '/uploads/registrations/' + filename },
      { headers: { 'Cache-Control': 'private, no-store' } });
    response.cookies.set('registration-upload', ticket, {
      httpOnly: true, sameSite: 'strict', secure: isSecureRequest(request),
      path: '/api/registrations', maxAge: 86400,
    });
    return response;
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر رفع الصورة.' }, { status: 500 });
  }
}
