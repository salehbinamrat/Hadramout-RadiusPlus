import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { InventoryError, listInventory, saveInventory } from '@/server/services/network-inventory';

const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers });

async function handle(request: Request, method: 'GET' | 'POST' | 'PUT' | 'PATCH') {
  try {
    const auth = await requirePermission('routers.view');
    if (!auth.authorized) return auth.response;
    const scope = await resolveSessionOperatorScope(auth.session);
    if (scope.isDenied || scope.userId !== auth.userId || (!scope.isGlobal && !scope.allowedRouterIds?.length)) {
      return fail('لا يوجد راوتر متاح ضمن نطاق الحساب.', 403);
    }
    const [manage, link] = await Promise.all([
      checkPermission(auth.userId, 'routers.manage'), checkPermission(auth.userId, 'customers.view'),
    ]);
    const access = { scope, canManage: manage.authorized, canLink: link.authorized };
    if (method === 'GET') {
      const result = await listInventory(access, new URL(request.url).searchParams);
      return NextResponse.json({ success: true, ...result }, { headers });
    }
    if (!manage.authorized) return manage.response;
    const device = await saveInventory(access, method, await request.json().catch(() => null));
    return NextResponse.json({ success: true, device }, { headers, status: method === 'POST' ? 201 : 200 });
  } catch (e) {
    if (e instanceof InventoryError) return fail(e.message, e.status);
    if (e instanceof ZodError) return fail('راجع حقول الجرد والمعرّفات والحدود الرقمية.', 400);
    const code = (e as { code?: string })?.code;
    if (code === 'P2002') return fail('معرّف العهدة غير متاح. راجع السجل قبل إضافة جهاز.', 409);
    if (code === 'P2034' || code === 'P2025' || code === 'P2003') return fail('تغيّرت بيانات الربط. حدّث القائمة وأعد المحاولة.', 409);
    return fail('تعذّر التحقق من جرد أجهزة الشبكة.', 500);
  }
}

export const GET = (request: Request) => handle(request, 'GET');
export const POST = (request: Request) => handle(request, 'POST');
export const PUT = (request: Request) => handle(request, 'PUT');
export const PATCH = (request: Request) => handle(request, 'PATCH');
