import { SettlementConflict } from '@/server/finance/settle-invoice';
import { attachManualProof } from '@/server/finance/manual-receipt';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { writeFile, unlink } from 'fs/promises';
import path from 'path';

/**
 * Upload Payment Proof
 * POST /api/customer/payments/[id]/proof
 */

// Helper to verify customer token
async function verifyCustomerToken(request: NextRequest) {
  try {
    const token = request.headers.get('authorization')?.replace('Bearer ', '');
    if (!token) return null;

    const session = await prisma.customerSession.findFirst({
      where: {
        token,
        verified: true,
        expiresAt: { gte: new Date() },
      },
    });

    if (!session) return null;

    return await prisma.pppoeUser.findUnique({
      where: { id: session.userId },
    });
  } catch (error) {
    console.error('Token verification error:', error);
    return null;
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await verifyCustomerToken(request);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Unauthorized' },
        { status: 401 }
      );
    }

    const { id: paymentId } = await params;

    // Verify payment belongs to user
    const payment = await prisma.manualPayment.findFirst({
      where: {
        id: paymentId,
        userId: user.id,
      },
      include: { invoice: { select: { status: true, userId: true, amount: true } } },
    });

    if (!payment) {
      return NextResponse.json(
        { success: false, message: 'Payment غير موجود' },
        { status: 404 }
      );
    }

    if (payment.invoice.userId !== user.id || !['PENDING', 'OVERDUE'].includes(payment.invoice.status)
      || payment.invoice.amount !== Number(payment.amount)) {
      return NextResponse.json({ success: false, message: 'لم تعد الفاتورة متاحة لإرفاق الإثبات.' }, { status: 409 });
    }
    if (payment.status !== 'PENDING' || payment.receiptImage) {
      return NextResponse.json({ success: false, message: 'عولجت الدفعة أو أرفق إثبات مسبقًا.' }, { status: 409 });
    }
    const formData = await request.formData();
    const file = formData.get('file') as File;

    if (!file) {
      return NextResponse.json(
        { success: false, message: 'File غير موجود' },
        { status: 400 }
      );
    }

    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json(
        { success: false, message: 'يجب أن يكون الملف صورة بصيغة (JPG أو PNG أو WEBP)' },
        { status: 400 }
      );
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      return NextResponse.json(
        { success: false, message: 'الحد الأقصى لحجم الملف 5 ميجابايت' },
        { status: 400 }
      );
    }

    // Generate unique filename
    const ext = file.type.split('/')[1];
    const filename = `payment-proof-${crypto.randomUUID()}.${ext}`;
    const { getUploadDir } = require('@/lib/upload-dir');
    const uploadDir = getUploadDir('payments');
    const filepath = path.join(uploadDir, filename);

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    await writeFile(filepath, buffer, { flag: 'wx' });

    const proofUrl = `/uploads/payments/${filename}`;
    await prisma.$transaction(tx => attachManualProof(tx, {
      id: paymentId, userId: user.id, invoiceId: payment.invoiceId, receiptImage: proofUrl,
    })).catch(async error => {
      if (error instanceof SettlementConflict) await unlink(filepath).catch(() => {});
      throw error;
    });

    return NextResponse.json({
      success: true,
      message: 'تم رفع إيصال الدفع بنجاح وبانتظار تأكيد الإدارة.',
      data: {
        id: paymentId, proofUrl, status: 'pending',
      },
    });
  } catch (error: any) {
    if (error instanceof SettlementConflict) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    console.error('Upload payment proof error:', error);
    return NextResponse.json(
      { success: false, message: 'حدث خطأ', error: error.message },
      { status: 500 }
    );
  }
}
