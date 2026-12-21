import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { reloadFreeRadius } from '@/server/services/radius/freeradius.service';

export async function POST() {
    const authCheck = await requireGlobalOperation(requirePermission('settings.edit'));
    if (!authCheck.authorized) return authCheck.response;
    try {
        await reloadFreeRadius(true);
        return NextResponse.json({ success: true, message: 'تمت مزامنة تعريفات الراوترات وإعادة تشغيل FreeRADIUS.' });
    } catch {
        return NextResponse.json({ success: false, error: 'فشلت مزامنة NAS أو إعادة تشغيل FreeRADIUS. تحقق من تجهيز أداة المزامنة وعناوين المصدر.' }, { status: 503 });
    }
}
