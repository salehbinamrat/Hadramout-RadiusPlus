import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { saveVoucherTemplate, voucherTemplateSaveFailure } from '@/lib/voucher-template-save';

// GET all templates (including linked profiles summary)
export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('vouchers.view');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية عرض قوالب الكروت.' }, { status: 403 });
    }

    if (new URL(request.url).searchParams.get('view') === 'picker') {
      const choices = await prisma.voucherTemplate.findMany({
        where: { isActive: true },
        select: { id: true, name: true, isActive: true, isDefault: true },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      });
      return NextResponse.json(choices, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    const templates = await prisma.voucherTemplate.findMany({
      include: {
        profiles: {
          select: { id: true, name: true },
        },
      },
      orderBy: [
        { isDefault: 'desc' },
        { createdAt: 'desc' },
      ],
    });

    return NextResponse.json(templates, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Get templates error:', error);
    return NextResponse.json(
      { error: 'تعذر جلب قوالب الكروت' },
      { status: 500 },
    );
  }
}

// POST create new template (supports visualConfig, backgroundImage, and profile linking)
export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied || !operatorScope.isGlobal) {
      return NextResponse.json(
        { error: 'إنشاء قوالب الكروت العامة متاح للمدير العام فقط لمنع التداخل بين الشبكات.' },
        { status: 403 },
      );
    }

    const template = await saveVoucherTemplate(prisma, await request.json());
    return NextResponse.json(template, { status: 201 });
  } catch (error) {
    const failure = voucherTemplateSaveFailure(error);
    console.error('Create template error:', failure.code);
    return NextResponse.json({ error: failure.error, code: failure.code }, { status: failure.status });
  }
}
