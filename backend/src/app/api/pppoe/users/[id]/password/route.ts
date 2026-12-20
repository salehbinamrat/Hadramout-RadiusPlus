import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';

const reply = (data: { password: string } | { error: string }, status: number) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

/** Explicit reveal only. Keep the credential out of subscriber payloads and audit records. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePermission('customers.view');
  if (!auth.authorized) {
    auth.response.headers.set('Cache-Control', 'private, no-store');
    return auth.response;
  }
  try {
    const actor = await resolveSessionOperatorScope(auth.session);
    if (!actor.isGlobal) return reply({ error: 'عرض كلمة المرور متاح للمدير العام فقط.' }, 403);
    const { id } = await params;
    if (!id.trim() || id.trim() !== id || id.length > 191) return reply({ error: 'معرّف غير صالح.' }, 400);
    return await prisma.$transaction(async tx => {
      // A demotion or deactivation racing with the request must also take effect.
      const active = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM admin_users WHERE id = ${actor.userId} AND isActive = 1 AND role = 'SUPER_ADMIN' LOCK IN SHARE MODE`;
      if (active[0]?.id !== actor.userId) return reply({ error: 'لم يعد الوصول متاحًا.' }, 403);
      const row = await tx.pppoeUser.findUnique({ where: { id }, select: { id: true, password: true } });
      if (row?.id !== id || !row.password) return reply({ error: 'كلمة المرور غير متاحة.' }, 404);
      await tx.activityLog.create({ data: {
        userId: actor.userId, username: actor.username, userRole: actor.role, module: 'pppoe',
        action: 'VIEW_PPPOE_PASSWORD', description: 'عرض كلمة مرور اشتراك',
        metadata: JSON.stringify({ subscriberId: row.id }),
      } });
      return reply({ password: row.password }, 200);
    });
  } catch {
    return reply({ error: 'تعذّر إتمام الطلب.' }, 500);
  }
}
