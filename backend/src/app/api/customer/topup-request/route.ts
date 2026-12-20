import { NextRequest, NextResponse } from 'next/server';
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { prisma } from '@/server/db/client';
import { notifyAdmins } from '@/server/services/notifications/event-notices.service';
import { rateLimit } from '@/server/middleware/rate-limit';
import { getUploadDir } from '@/lib/upload-dir';
import { maxProofSize, parseTopupForm } from '@/server/finance/topup-request';

async function decodeProof(proof: File) {
  try {
    const image = sharp(await proof.arrayBuffer(), { limitInputPixels: 32_000_000 });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) return null;
    // Never persist a client filename, active content or EXIF location.
    return await image.rotate().jpeg({ quality: 92 }).toBuffer();
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, { max: 5, windowMs: 60 * 1000 });
  if (limited) return NextResponse.json({ error: 'طلبات كثيرة. حاول بعد دقيقة.' }, { status: 429 });

  try {
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    const session = token && await prisma.customerSession.findFirst({
      where: { token, verified: true, expiresAt: { gt: new Date() } }, select: { token: true, userId: true },
    });
    if (!session || session.token !== token) {
      return NextResponse.json({ error: 'أعد تسجيل الدخول.' }, { status: 401 });
    }
    const user = await prisma.pppoeUser.findUnique({
      where: { id: session.userId }, select: { id: true, name: true, username: true, balance: true },
    });
    if (!user || user.id !== session.userId) {
      return NextResponse.json({ error: 'المشترك غير موجود.' }, { status: 404 });
    }
    if (Number(request.headers.get('content-length')) > maxProofSize + 64 * 1024) {
      return NextResponse.json({ error: 'الحد الأقصى لحجم الصورة 5 ميجابايت.' }, { status: 413 });
    }
    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: 'صيغة طلب الشحن غير صالحة.' }, { status: 400 });
    const data = parseTopupForm(form);
    if ('error' in data) return NextResponse.json({ error: data.error }, { status: 400 });
    const { amount, paymentMethod, note, proof } = data;
    if (user.balance + amount > 2147483647) {
      return NextResponse.json({ error: 'يتجاوز الشحن الحد الأقصى لرصيد المحفظة.' }, { status: 409 });
    }
    let proofPath: string | null = null;
    let written: string | null = null;
    if (proof) {
      const buffer = await decodeProof(proof);
      if (!buffer) return NextResponse.json({ error: 'أرفق صورة JPG أو PNG أو WEBP صالحة.' }, { status: 400 });
      const filename = `topup-${crypto.randomUUID()}.jpg`;
      written = join(getUploadDir('topup-proofs'), filename);
      await writeFile(written, buffer, { flag: 'wx' });
      proofPath = `/uploads/topup-proofs/${filename}`;
    }

    const row = await prisma.topupRequest.create({
      data: { pppoeUserId: user.id, pppoeUsername: user.username, requestedBy: user.name,
        amount, paymentMethod, note, proofPath },
    }).catch(async error => {
      if (written) await unlink(written).catch(() => {});
      throw error;
    });

    await notifyAdmins({
      type: 'topup_request', title: 'طلب شحن رصيد',
      // The bell reaches all admins. Keep identities and amounts on the scoped list.
      message: 'يوجد طلب شحن جديد بانتظار المراجعة.',
      link: '/admin/topup-requests',
    });
    return NextResponse.json({
      success: true, message: 'تم إرسال طلب الشحن بنجاح',
      transaction: { id: row.id, amount, reference: 'TOPUP-' + row.id, status: row.status },
    });
  } catch (error) {
    console.error('Top-up request error:', error);
    return NextResponse.json({ error: 'تعذر معالجة طلب الشحن' }, { status: 500 });
  }
}
