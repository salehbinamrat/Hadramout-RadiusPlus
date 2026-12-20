import { NextRequest, NextResponse } from 'next/server';
import { verifyTechnician } from '@/server/auth/technician-auth';
import { validSubscriberBody } from '@/server/services/subscriber-register';
import { createPppoeUser } from '@/server/services/pppoe.service';
import { technicianIdForAdminUser } from '@/server/services/technician-link.service';

export async function POST(req: NextRequest) {
  const tech = await verifyTechnician(req);
  if (!tech) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json().catch(() => null);
    if (!validSubscriberBody(body) || body.pppoeCustomerId) {
      return NextResponse.json({ error: 'بيانات المشترك غير صالحة.' }, { status: 400 });
    }
    const { username, password, profileId, name, phone } = body;

    if (!username || !password || !profileId || !name || !phone) {
      return NextResponse.json(
        { error: 'الحقول المطلوبة: username, password, profileId, name, phone' },
        { status: 400 },
      );
    }

    const mockSession = {
      user: { id: tech.id, name: tech.name, email: '' },
      expires: new Date(Date.now() + 86400000).toISOString(),
    } as any;

    // Mark as pending approval — technician registrations need admin approval
    const createBody = {
      ...body,
      // Admin-account technicians are credited through their linked technicians row.
      registeredByTechnicianId: !tech.isAdminUser ? tech.id : await technicianIdForAdminUser(tech.id),
      pendingApproval: true,
    };

    const result = await createPppoeUser(createBody, mockSession, req);

    // Notify admins about the pending registration
    try {
      const { NotificationService } = await import('@/server/services/notifications/dispatcher.service');
      await NotificationService.create({
        type: 'technician_registration_pending',
        title: 'تسجيل مشترك جديد بانتظار الموافقة',
        message: `قام الفني ${tech.name} بتسجيل ${name} (${username}) وبانتظار موافقة الإدارة.`,
        link: '/admin/pppoe/approvals',
      });
    } catch { /* best-effort */ }

    return NextResponse.json({ success: true, ...result, pendingApproval: true }, { status: 201 });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'DUPLICATE_USERNAME') {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err.code === 'NOT_FOUND') {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err.code === 'VALIDATION') return NextResponse.json({ error: err.message }, { status: 400 });
    console.error('Technician registration failed');
    return NextResponse.json({ error: 'تعذر إنشاء مشترك' }, { status: 500 });
  }
}
