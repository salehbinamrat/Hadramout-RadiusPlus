import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { setInvoiceConfirmation } from '@/server/services/settlement.service';

const MAX_BATCH = 500;

/** Confirm (or take back the confirmation of) several collector payments at once. */
export async function POST(req: NextRequest) {
  const authCheck = await requirePermission('keuangan.edit', 'global');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { invoiceIds, confirm, expectedAmount, expectedCount } = await req.json().catch(() => null) ?? {};
    if (!Array.isArray(invoiceIds) || invoiceIds.length === 0 || invoiceIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > 191)) {
      return NextResponse.json({ error: 'يجب تحديد فاتورة واحدة على الأقل' }, { status: 400 });
    }
    if (new Set(invoiceIds).size !== invoiceIds.length) return NextResponse.json({ error: 'تكرار الفاتورة' }, { status: 400 });
    if (invoiceIds.length > MAX_BATCH) {
      return NextResponse.json({ error: `الحد الأقصى ${MAX_BATCH} دفعة في العملية الواحدة` }, { status: 400 });
    }
    if (typeof confirm !== 'boolean') {
      return NextResponse.json({ error: 'يجب أن تكون قيمة التأكيد true أو false' }, { status: 400 });
    }

    let expected;
    if (expectedAmount !== undefined || expectedCount !== undefined) {
      if (!Number.isSafeInteger(expectedAmount) || expectedAmount < 0 || expectedCount !== invoiceIds.length) {
        return NextResponse.json({ error: 'إجمالي غير صالح' }, { status: 400 });
      }
      expected = { amount: expectedAmount, count: expectedCount };
    }
    const updated = await setInvoiceConfirmation(invoiceIds, confirm, authCheck.userId, expected);
    if (updated === null) return NextResponse.json({ error: 'تغيرت التوريدات أو الصلاحية. حدّث القائمة.' }, { status: 409 });
    return NextResponse.json({ success: true, updated });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
