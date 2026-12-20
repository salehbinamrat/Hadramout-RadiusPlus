import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomUUID } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { prisma } from '@/server/db/client';
import { notifyAdmins } from '@/server/services/notifications/event-notices.service';
import { rateLimit } from '@/server/middleware/rate-limit';
import { getUploadDir } from '@/lib/upload-dir';
import { maxProofSize, parseTopupForm, topupRequestId } from '@/server/finance/topup-request';

function digest(input: string | Uint8Array) {
  return createHash('sha256').update(input).digest('hex');
}

async function decodeProof(bytes: Uint8Array) {
  try {
    const image = sharp(bytes, { limitInputPixels: 32_000_000 });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) return null;
    return await image.rotate().jpeg({ quality: 92 }).toBuffer();
  } catch {
    return null;
  }
}

// Share only work still running in this process, never a receipt or a decision.
// A transaction and its own session check are still required for every caller.
const encoding = new Map<string, Promise<Buffer | null>>();
function encodeOnce(userId: string, requestHash: string, bytes: Uint8Array) {
  const id = JSON.stringify([userId, requestHash]);
  const pending = encoding.get(id);
  if (pending) return pending;
  const job = decodeProof(bytes).finally(() => encoding.delete(id));
  encoding.set(id, job);
  return job;
}

const failure = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, { max: 5, windowMs: 60 * 1000 });
  if (limited) return failure('طلبات كثيرة. حاول بعد دقيقة.', 429);

  const rowId = randomUUID();
  let written: string | undefined;
  try {
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    const session = token && await prisma.customerSession.findFirst({
      where: { token, verified: true, expiresAt: { gt: new Date() } }, select: { token: true, userId: true },
    });
    if (!session || session.token !== token) return failure('أعد تسجيل الدخول.', 401);
    if (Number(request.headers.get('content-length')) > maxProofSize + 64 * 1024) {
      return failure('الحد الأقصى لحجم الصورة 5 ميجابايت.', 413);
    }
    const form = await request.formData().catch(() => null);
    if (!form) return failure('صيغة طلب الشحن غير صالحة.', 400);
    const key = topupRequestId(form, request.headers.get('Idempotency-Key'));
    if ('error' in key) return failure(key.error, 400);
    const data = parseTopupForm(form);
    if (data.error !== undefined) return failure(data.error, 400);
    const { amount, paymentMethod, note, proof } = data;
    // Preserve the stored fingerprint across upgrades, regardless of the
    // multipart boundary, filename or Sharp version.
    const bytes = proof ? await proof.arrayBuffer().then(b => new Uint8Array(b)).catch(() => null) : null;
    if (proof && !bytes) return failure('تعذّرت قراءة صورة الإثبات.', 400);
    const requestKey = key.id ? digest(JSON.stringify([session.userId, key.id])) : null;
    const requestHash = digest(JSON.stringify([amount, paymentMethod, note, bytes ? digest(bytes) : null]));

    // This lookup is a hint only. Never return data from it or insert a
    // transfer without a validated proof if a pending match has disappeared.
    const knownProof = bytes && await prisma.topupRequest.findFirst({
      where: { pppoeUserId: session.userId, requestKey, requestHash, proofPath: { not: null },
        ...(!requestKey && { status: 'PENDING' as const }) },
      select: { id: true },
    });
    const submit = (jpeg: Buffer | null) => prisma.$transaction(async tx => {
      // Serialize submissions from this customer only. Plain reads below do not
      // take a second row lock in the reverse order of the approval transaction.
      const [user] = await tx.$queryRaw<{ id: string; name: string; username: string; balance: number }[]>
        `SELECT id, name, username, balance FROM pppoe_users WHERE id = ${session.userId} FOR UPDATE`;
      if (!user || user.id !== session.userId) return failure('المشترك غير موجود.', 404);
      // The upload or a concurrent decision may have taken time. A revoked
      // or reassigned token must not obtain a receipt or post a transfer.
      const current = await tx.customerSession.findFirst({
        where: { token, userId: user.id, verified: true, expiresAt: { gt: new Date() } },
        select: { token: true, userId: true },
      });
      if (!current || current.token !== token || current.userId !== user.id) return failure('أعد تسجيل الدخول.', 401);
      // A key survives approval and rejection. For legacy clients we can only
      // coalesce identical, still-pending unkeyed forms, never infer a new intent.
      const existing = requestKey
        ? await tx.topupRequest.findUnique({ where: { requestKey } })
        : await tx.topupRequest.findFirst({
            where: { pppoeUserId: user.id, requestKey: null, requestHash, status: 'PENDING' },
          });
      // Only an explicit key proves we are returning an earlier receipt, not
      // requesting new credit. Keep the wallet ceiling for legacy submissions.
      if ((!requestKey || !existing) && user.balance + amount > 2147483647) {
        return failure('يتجاوز الشحن الحد الأقصى لرصيد المحفظة.', 409);
      }
      if (existing) {
        if (existing.pppoeUserId !== user.id || existing.requestHash !== requestHash) {
          return failure('استُخدم معرّف الطلب لبيانات مختلفة. راجع الطلب السابق.', 409);
        }
        return { row: existing, replayed: true };
      }
      if (proof && !jpeg) return null;
      const filename = jpeg ? `topup-${randomUUID()}.jpg` : null;
      const row = await tx.topupRequest.create({
        data: { id: rowId, pppoeUserId: user.id, pppoeUsername: user.username, requestedBy: user.name,
          amount, paymentMethod, note, requestKey, requestHash,
          proofPath: filename ? `/uploads/topup-proofs/${filename}` : null },
      });
      if (jpeg && filename) {
        const path = join(getUploadDir('topup-proofs'), filename);
        const file = await open(path, 'wx');
        written = path;
        try { await file.writeFile(jpeg); }
        finally { await file.close(); }
      }
      return { row, replayed: false };
    }, { isolationLevel: 'ReadCommitted', timeout: 15000 });

    let result = knownProof ? await submit(null) : null;
    if (!result) {
      // An unkeyed match can be decided between the hint and the row lock.
      // Decode outside that lock and recheck for races in the write transaction.
      const jpeg = bytes ? await encodeOnce(session.userId, requestHash, bytes) : null;
      if (bytes && !jpeg) return failure('أرفق صورة JPG أو PNG أو WEBP صالحة.', 400);
      result = await submit(jpeg);
      if (!result) throw new Error('Proof missing during submission');
    }
    if (result instanceof Response) return result;
    const { row, replayed } = result;
    if (!replayed) await notifyAdmins({
      type: 'topup_request', title: 'طلب شحن رصيد',
      message: 'يوجد طلب شحن جديد بانتظار المراجعة.',
      link: '/admin/topup-requests',
    });
    return NextResponse.json({
      success: true, replayed,
      message: replayed ? 'تم العثور على طلب الشحن السابق.' : 'تم إرسال طلب الشحن بنجاح',
      transaction: { id: row.id, amount: row.amount, reference: 'TOPUP-' + row.id, status: row.status },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    if (written) {
      // Lost commit acknowledgements are ambiguous. Preserve a receipt unless
      // the database confirms that the insert did not survive.
      const stored = await prisma.topupRequest.findUnique({ where: { id: rowId }, select: { id: true } })
        .catch(() => undefined);
      if (stored === null) await unlink(written).catch(() => {});
    }
    console.error('Manual top-up submission could not be confirmed.');
    return failure('تعذر تأكيد طلب الشحن. أعد المحاولة بنفس البيانات.', 500);
  }
}
