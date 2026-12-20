import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { setDayConfirmation } from '@/server/services/settlement.service';
import { validSettlementCalendarDay } from '@/server/collector-settlement-dates';

async function changeDay(req: NextRequest, confirm: boolean) {
  const auth = await requirePermission('keuangan.edit', 'global');
  if (!auth.authorized) return auth.response;
  const invalid = () => NextResponse.json({ error: 'تحقق من المحصّل وتاريخ التسوية والإجمالي.' }, { status: 400 });
  try {
    const params = new URL(req.url).searchParams;
    if (!confirm && ['date','collectorId','expectedCount','expectedAmount'].some(key => params.getAll(key).length > 1)) return invalid();
    const body = confirm ? await req.json().catch(() => null) : Object.fromEntries(params);
    if (!body || typeof body.collectorId !== 'string' || !body.collectorId.trim() || body.collectorId.length > 191 ||
        !validSettlementCalendarDay(body.date)) return invalid();
    let expected;
    if (body.expectedCount !== undefined || body.expectedAmount !== undefined) {
      if (![body.expectedCount, body.expectedAmount].every(value =>
        (typeof value === 'number' || typeof value === 'string') &&
        /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)))) return invalid();
      expected = { count: Number(body.expectedCount), amount: Number(body.expectedAmount) };
    }
    const result = await setDayConfirmation(body.collectorId, body.date, confirm, auth.userId, expected);
    if (!result) return NextResponse.json({ error: 'تغيّرت التوريدات أو الصلاحية. حدّث القائمة.' }, { status: 409 });
    return NextResponse.json({ success: true, ...result });
  } catch {
    return NextResponse.json({ error: 'تعذر تسجيل التسوية.' }, { status: 500 });
  }
}
export async function POST(req: NextRequest) { return changeDay(req, true); }
export async function DELETE(req: NextRequest) { return changeDay(req, false); }
