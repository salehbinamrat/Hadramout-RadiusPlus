import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { NoticeError, parseNotice, prepareNotices } from '@/server/services/notifications/subscriber-notice';
import { deliverNotices } from '@/server/services/notifications/subscriber-delivery';

export async function POST(request: NextRequest) {
  try {
    const auth = await requirePermission('notifications.manage');
    if (!auth.authorized) return auth.response;
    const scope = await resolveSessionOperatorScope(auth.session);
    const input = parseNotice(await request.json().catch(() => null));
    const recipients = await prepareNotices(scope, input);
    if (input.preview) {
      return NextResponse.json({
        success: true,
        recipients: recipients.map(({ userId, name, invoiceId, invoiceNumber, reason }) =>
          ({ userId, name, invoiceId, invoiceNumber, reason })),
      }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const result = await deliverNotices(scope.userId, input, recipients);
    // Older clients show a success toast on any HTTP 2xx response.
    if (!input.requestId && !result.success) {
      return NextResponse.json({ ...result, error: result.message }, { status: 422 });
    }
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof NoticeError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json({ success: false, error: 'تعذّر التحقق من نتيجة الإرسال. أعد الطلب بنفس المعرّف.' }, { status: 500 });
  }
}
