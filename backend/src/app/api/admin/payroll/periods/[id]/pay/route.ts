import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { auditKepegawaian } from '@/server/services/kepegawaian.service';

/** APPROVED -> PAID. The status guard sits in the update itself, so two clicks cannot both apply it. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await requirePermission('payroll.approve');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id } = await params;
    const period = await prisma.payrollPeriod.findUnique({ where: { id }, include: { _count: { select: { payslips: true } } } });
    if (!period) return NextResponse.json({ error: 'الفترة غير موجود' }, { status: 404 });
    if (period._count.payslips === 0) return NextResponse.json({ error: 'لا تحتوي الفترة على قسائم رواتب بعد. احسب الرواتب أولًا' }, { status: 409 });
    const now = new Date();
    const res = await prisma.payrollPeriod.updateMany({
      where: { id, status: 'APPROVED' },
      data: { status: 'PAID', paidAt: now },
    });
    if (res.count === 0) return NextResponse.json({ error: 'تغيّرت حالة الفترة مسبقًا. يرجى تحديث الصفحة' }, { status: 409 });
    await auditKepegawaian({ authCheck, req, action: 'UPDATE', description: `تم صرف رواتب شهر ${period.month}`, metadata: { periodId: id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Payroll pay error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
