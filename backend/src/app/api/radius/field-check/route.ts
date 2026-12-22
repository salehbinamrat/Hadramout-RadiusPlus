import { isIPv4 } from 'node:net';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { prisma } from '@/server/db/client';
import { onlineRouterSelect, subscriberNasAddresses } from '@/server/services/radius/access-policy';
import { fieldCheck } from '@/server/services/radius/field-check';

const reply = (body: object, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });

export async function GET(request: Request) {
  try {
    const auth = await requirePermission('network.view');
    if (!auth.authorized) return auth.response;
    const scope = await resolveSessionOperatorScope(auth.session);
    const params = new URL(request.url).searchParams;
    const id = params.get('routerId');
    const since = params.get('since');
    if (
      !id ||
      id.length > 191 ||
      id !== id.trim() ||
      params.getAll('routerId').length !== 1 ||
      params.getAll('since').length > 1 ||
      (since !== null && !/^\d{13}$/.test(since))
    )
      return reply({ error: 'تحقق من الراوتر ووقت بدء التجربة.' }, 400);
    if (!canAccessRouter(scope, id)) return reply({ error: 'الراوتر خارج نطاقك.' }, 403);
    const lease = workloadGuard.acquire('report_export', id);
    if (!lease.acquired) return reply({ error: lease.messageAr }, 429);
    try {
      const router = await prisma.router.findUnique({ where: { id }, select: onlineRouterSelect });
      if (!router || router.id !== id || !router.isActive || router.authMode !== 'radius')
        return reply({ error: 'اختر راوتر RADIUS نشطًا.' }, 404);
      const addresses = (await subscriberNasAddresses(prisma, router)).filter(isIPv4);
      if (!addresses.includes(router.nasname))
        return reply({ error: 'راجع تفرّد عنوان مصدر RADIUS المسجّل قبل بدء الفحص.' }, 409);
      const report = await fieldCheck(prisma, id, addresses, since === null ? null : Number(since));
      if (!report) return reply({ error: 'وقت البداية خارج آخر 24 ساعة. ابدأ جولة جديدة.' }, 400);
      return reply(report);
    } finally {
      lease.release?.();
    }
  } catch {
    return reply({ error: 'تعذرت قراءة أدلة التجربة. تحقق من جاهزية سجل RADIUS.' }, 503);
  }
}
