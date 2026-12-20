import { NextRequest, NextResponse } from 'next/server';
import { writeFile } from 'fs/promises';
import { join } from 'path';
import { claimedFilename } from '@/server/services/upload-claim';
import { requirePermission } from '@/server/middleware/api-auth';
import { getUploadDir } from '@/lib/upload-dir';
import { prisma } from '@/server/db/client';
import { readMobilePhoto } from '@/server/services/mobile-photo-upload';

export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;
  const admin = await prisma.adminUser.findUnique({
    where: { id: authCheck.userId }, select: { isActive: true },
  });
  if (!admin?.isActive) return NextResponse.json({ success: false, error: 'غير مصرح.' }, { status: 403 });

  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ success: false, error: 'صيغة الطلب غير صالحة.' }, { status: 400 });
  const photo = await readMobilePhoto(form, 'admin');
  if ('error' in photo) return NextResponse.json({ success: false, error: photo.error }, { status: 400 });

  try {
    const subfolder = photo.kind === 'idCard' ? 'id-cards' : 'installations';
    const filename = claimedFilename('admin:' + authCheck.userId, 'pppoe-customers/' + subfolder, photo.extension);
    const uploadDir = getUploadDir('pppoe-customers', subfolder);
    await writeFile(join(uploadDir, filename), photo.data, { mode: 0o600, flag: 'wx' });
    return NextResponse.json({ success: true, url: `/uploads/pppoe-customers/${subfolder}/${filename}`, filename }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر رفع الملف.' }, { status: 500 });
  }
}
