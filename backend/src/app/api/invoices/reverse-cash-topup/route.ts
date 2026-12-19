import { NextRequest, NextResponse } from 'next/server';
import { parseBody, z } from '@/lib/parse-body';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { prisma } from '@/server/db/client';
import { ReversalConflict, reverseCashTopup } from '@/server/finance/invoice-reversal';

const correction = z.object({
  invoiceId: z.string().min(1).max(191),
  invoiceNumber: z.string().min(1).max(187),
  amount: z.number().int().positive(),
  reason: z.string().trim().min(5).max(300),
}).strict();

export async function POST(request: NextRequest) {
  const auth = await requirePermission('invoices.approve');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  if (!scope.isGlobal || scope.isDenied || scope.userId !== auth.userId) {
    return NextResponse.json({ error: 'يتطلب عكس الشحن اعتماد المدير الرئيسي.' }, { status: 403 });
  }
  const { data, error } = await parseBody(request, correction);
  if (error) return error;
  try {
    const reversal = await reverseCashTopup(prisma, data, auth.userId);
    return NextResponse.json({ success: true, ...reversal });
  } catch (err) {
    if (err instanceof ReversalConflict) return NextResponse.json({ error: err.message }, { status: 409 });
    return NextResponse.json({ error: 'تعذر تأكيد العكس. راجع القيد وحالة الفاتورة قبل إعادة المحاولة.' }, { status: 500 });
  }
}
