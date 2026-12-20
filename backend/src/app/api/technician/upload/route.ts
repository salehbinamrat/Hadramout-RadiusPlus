import { NextRequest, NextResponse } from 'next/server';
import { writeFile } from 'fs/promises';
import { join } from 'path';
import { getUploadDir } from '@/lib/upload-dir';
import { claimedFilename } from '@/server/services/upload-claim';
import { verifyTechnician } from '@/server/auth/technician-auth';
import { readMobilePhoto } from '@/server/services/mobile-photo-upload';

export const dynamic = 'force-dynamic';

const TARGETS = {
  ticket: ['tickets'],
  idCard: ['pppoe-customers', 'id-cards'],
  installation: ['pppoe-customers', 'installations'],
};

export async function POST(req: NextRequest) {
  const tech = await verifyTechnician(req);
  if (!tech) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ success: false, error: 'صيغة الطلب غير صالحة.' }, { status: 400 });
  const photo = await readMobilePhoto(form, 'technician');
  if ('error' in photo) return NextResponse.json({ success: false, error: photo.error }, { status: 400 });

  try {
    const target = TARGETS[photo.kind];
    const filename = claimedFilename('technician:' + tech.id, target.join('/'), photo.extension);
    await writeFile(join(/*turbopackIgnore: true*/ getUploadDir(...target), filename), photo.data, { mode: 0o600, flag: 'wx' });
    return NextResponse.json({ success: true, url: `/uploads/${target.join('/')}/${filename}` }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر رفع الملف.' }, { status: 500 });
  }
}
