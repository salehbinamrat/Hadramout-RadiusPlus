import { readReceiptUpload } from '@/server/services/receipt-upload';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { submitManualReceipt } from '@/server/finance/manual-receipt';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { writeFile, unlink } from 'fs/promises';
import path from 'path';
import { getUploadDir } from '@/lib/upload-dir';

async function verifyCustomerToken(request: NextRequest) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return null;
  const session = await prisma.customerSession.findFirst({
    where: { token, verified: true, expiresAt: { gt: new Date() } },
  });
  if (!session || session.token !== token) return null;
  return prisma.pppoeUser.findUnique({ where: { id: session.userId } });
}

/**
 * POST /api/customer/invoices/[id]/manual-payment
 * Submit manual bank-transfer proof for an unpaid invoice.
 *
 * Body (multipart/form-data):
 *   bankName*     — name of the bank used
 *   accountName*  — sender's account name
 *   notes         — optional notes
 *   file          — optional proof image (jpg/png/webp, max 5 MB)
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await verifyCustomerToken(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { id: invoiceId } = await params;

    // Verify invoice belongs to this user and is unpaid
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, userId: user.id },
    });

    if (!invoice) {
      return NextResponse.json({ success: false, error: 'الفاتورة غير موجودة' }, { status: 404 });
    }

    if (invoice.status !== 'PENDING' && invoice.status !== 'OVERDUE') {
      return NextResponse.json({ success: false, error: 'الفاتورة مدفوعة أو ملغاة' }, { status: 400 });
    }

    // Check for existing pending manual payment for this invoice
    const existing = await prisma.manualPayment.findFirst({
      where: { invoiceId, status: 'PENDING' },
    });

    if (existing) {
      return NextResponse.json(
        { success: false, error: 'تم إرسال إيصال التحويل مسبقاً وهو قيد مراجعة الإدارة' },
        { status: 409 }
      );
    }

    const formData = await request.formData();
    // Older apps omit expectedAmount. Current clients confirm the figure
    // shown before the customer transferred money. submitManualReceipt
    // checks it again under the invoice lock after processing the image.
    const expectedAmount = formData.get('expectedAmount');
    if (expectedAmount !== null && Number(expectedAmount) !== invoice.amount) {
      return NextResponse.json({ success: false, error: 'تغيّر المبلغ. حدّث الفاتورة وراجع الحوالة.' }, { status: 409 });
    }
    const bankName = (formData.get('bankName') as string | null)?.trim();
    const accountName = (formData.get('accountName') as string | null)?.trim();
    const notes = (formData.get('notes') as string | null)?.trim() || null;
    const file = formData.get('file');
    if (formData.getAll('file').length > 1) return NextResponse.json({ success: false, error: 'أرفق صورة واحدة.' }, { status: 400 });

    if (!bankName) {
      return NextResponse.json({ success: false, error: 'اسم البنك مطلوب' }, { status: 400 });
    }
    if (!accountName) {
      return NextResponse.json({ success: false, error: 'اسم المرسِل مطلوب' }, { status: 400 });
    }

    let receiptImage: string | null = null;
    let written: string | null = null;
    if (file !== null) {
      const proof = await readReceiptUpload(file);
      if (!proof) return NextResponse.json({ success: false, error: 'أرفق صورة صالحة حتى 5 ميجابايت.' }, { status: 400 });
      const ext = proof.extension;
      const filename = `manual-proof-${crypto.randomUUID()}.${ext}`;
      const uploadDir = getUploadDir('payment-proofs');
      written = path.join(uploadDir, filename);
      await writeFile(written, proof.data, { mode: 0o600, flag: 'wx' });
      receiptImage = `/uploads/payment-proofs/${filename}`;
    }

    const manualPayment = await prisma.$transaction(tx => submitManualReceipt(tx, {
      userId: user.id, invoiceId, amount: invoice.amount, paymentDate: new Date(),
      bankName, accountName, notes, receiptImage,
    }, { id: user.id })).catch(async error => {
      if (written && error instanceof SettlementConflict) await unlink(written).catch(() => {});
      throw error;
    });

    return NextResponse.json({
      success: true,
      message: 'تم إرسال إيصال التحويل بنجاح، وستقوم الإدارة بالمراجعة والتأكيد خلال 24 ساعة.',
      data: { id: manualPayment.id, status: 'pending' },
    });
  } catch (error: unknown) {
    if (error instanceof SettlementConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    return NextResponse.json({ success: false, error: 'حدث خطأ server' }, { status: 500 });
  }
}
