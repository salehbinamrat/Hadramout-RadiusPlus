import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { saveVoucherTemplate, voucherTemplateSaveFailure } from '@/lib/voucher-template-save';

// GET single template
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const authCheck = await requirePermission('vouchers.view');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية عرض قوالب الكروت.' }, { status: 403 });
    }

    const { id } = await context.params;
    const template = await prisma.voucherTemplate.findUnique({
      where: { id },
      include: { profiles: { select: { id: true, name: true } } },
    });

    if (!template) {
      return NextResponse.json({ error: 'القالب غير موجود' }, { status: 404 });
    }

    return NextResponse.json(template);
  } catch (error) {
    console.error('Get template error:', error);
    return NextResponse.json({ error: 'تعذر جلب القالب' }, { status: 500 });
  }
}

// PUT update template (supports visualConfig, backgroundImage, default toggle, and profile links)
export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied || !operatorScope.isGlobal) {
      return NextResponse.json(
        { error: 'تعديل قوالب الكروت العامة متاح للمدير العام فقط لمنع التداخل بين الشبكات.' },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const updated = await saveVoucherTemplate(prisma, await request.json(), id);
    return NextResponse.json(updated);
  } catch (error) {
    const failure = voucherTemplateSaveFailure(error);
    console.error('Update template error:', failure.code);
    return NextResponse.json({ error: failure.error, code: failure.code }, { status: failure.status });
  }
}

// DELETE template (checks linked profiles first; requires ?force=true to unlink & delete)
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const authCheck = await requirePermission('vouchers.delete');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied || !operatorScope.isGlobal) {
      return NextResponse.json(
        { error: 'حذف قوالب الكروت العامة متاح للمدير العام فقط.' },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const force = request.nextUrl.searchParams.get('force') === 'true';

    const result = await prisma.$transaction(async (tx) => {
      const linkedProfiles = await tx.hotspotProfile.findMany({
        where: { voucherTemplateId: id },
        select: { id: true, name: true },
      });

      if (linkedProfiles.length > 0 && !force) {
        return { conflict: true as const, linkedProfiles };
      }

      if (linkedProfiles.length > 0 && force) {
        await tx.hotspotProfile.updateMany({
          where: { voucherTemplateId: id },
          data: { voucherTemplateId: null },
        });
      }

      await tx.voucherTemplate.delete({ where: { id } });
      return { conflict: false as const };
    });

    if (result.conflict) {
      return NextResponse.json(
        {
          error: `لا يمكن حذف القالب لأنه مرتبط بـ ${result.linkedProfiles.length} باقة (${result.linkedProfiles.map((p) => p.name).join('، ')}). أعد ربط الباقات أو أكد الحذف.`,
          linkedProfiles: result.linkedProfiles,
        },
        { status: 409 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Delete template error:', error);
    if (error.code === 'P2025') {
      return NextResponse.json({ error: 'القالب غير موجود' }, { status: 404 });
    }
    return NextResponse.json({ error: 'تعذر حذف القالب' }, { status: 500 });
  }
}
