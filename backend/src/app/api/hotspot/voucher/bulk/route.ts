import { boundedImportBody } from '@/server/services/radius/import-request';
import { voucherImportRateLimit } from '@/server/middleware/rate-limit';
import { ImportFormatError, importVoucherCsv } from '@/server/services/radius/voucher-import';
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope, canAccessRouter, sanitizeCsvCell } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { syncVoucherToRadius } from '@/server/services/radius/hotspot-sync.service';

export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('vouchers.view');
  if (!authCheck.authorized) return authCheck.response;
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type');

  try {
    if (type === 'template') {
      // Download CSV template supporting all 3 login modes: username_only, same, different
      const template = `code,password,voucherType
HOTSPOT123,,username_only
HOTSPOT456,HOTSPOT456,same
HOTSPOT789,PASS789,different`;

      return new NextResponse(template, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="hotspot-voucher-template.csv"',
        },
      });
    } else if (type === 'export') {
      const operatorScope = await resolveSessionOperatorScope(authCheck.session);
      const requestedRouterId = searchParams.get('routerId');
      const scopeCheck = intersectRouterScope(operatorScope, requestedRouterId, 'routerId');
      if (!scopeCheck.allowed) {
        return NextResponse.json({ error: 'ليس لديك صلاحية تصدير كروت هذه الشبكة' }, { status: 403 });
      }

      // Export scoped vouchers to CSV with formula-injection protection
      const vouchers = await prisma.hotspotVoucher.findMany({
        where: scopeCheck.where as any,
        include: {
          profile: true,
        },
        orderBy: {
          createdAt: 'desc',
        },
        take: 25000,
      });

      let csv = 'code,password,voucherType,batchCode,profileName,status,firstLoginAt,expiresAt,lastUsedBy,createdAt\n';

      vouchers.forEach(voucher => {
        const row = [
          voucher.code,
          voucher.password || '',
          voucher.voucherType || 'same',
          voucher.batchCode || '',
          voucher.profile?.name || '',
          voucher.status,
          voucher.firstLoginAt ? new Date(voucher.firstLoginAt).toISOString() : '',
          voucher.expiresAt ? new Date(voucher.expiresAt).toISOString() : '',
          voucher.lastUsedBy || '',
          new Date(voucher.createdAt).toISOString(),
        ];
        csv += row.map(field => sanitizeCsvCell(field)).join(',') + '\n';
      });

      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="hotspot-vouchers-export-${new Date().toISOString().split('T')[0]}.csv"`,
        },
      });
    }

    return NextResponse.json({ error: 'Invalid type parameter' }, { status: 400 });
  } catch (error) {
    console.error('Bulk operation error:', error);
    return NextResponse.json(
      { error: 'Failed to process request' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('vouchers.generate');
    if (!authCheck.authorized) return authCheck.response;

    if (await voucherImportRateLimit(authCheck.userId))
      return NextResponse.json({ error: 'طلبات كثيرة. انتظر دقيقة ثم أعد المحاولة.' }, { status: 429 });
    const formData = await (await boundedImportBody(request)).formData();
    const file = formData.get('file') as File;
    const profileId = formData.get('profileId') as string;
    const batchCode = formData.get('batchCode') as string;
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية استيراد الكروت' }, { status: 403 });
    }
    let routerId = (formData.get('routerId') as string | null) || null;
    if (!operatorScope.isGlobal) {
      if (!routerId && operatorScope.allowedRouterIds?.length === 1) {
        routerId = operatorScope.allowedRouterIds[0];
      }
      if (!routerId || !canAccessRouter(operatorScope, routerId)) {
        return NextResponse.json({ error: 'يجب تحديد شبكة مصرح بها لاستيراد الكروت' }, { status: 403 });
      }
    }
    if (!routerId || typeof routerId!=='string' || !await prisma.router.findFirst({
      where:{id:routerId,isActive:true,authMode:'radius'},select:{id:true},
    })) return NextResponse.json({error:'اختر راوتر RADIUS نشطًا.'},{status:400});
    const defaultVoucherTypeRaw = (formData.get('voucherType') as string | null) || 'same';


    if (!file || typeof file.text !== 'function' || !profileId) {
      return NextResponse.json(
        { error: 'الملف والباقة مطلوبان' },
        { status: 400 }
      );
    }

    // Verify profile exists
    const profile = await prisma.hotspotProfile.findUnique({
      where: { id: profileId },
    });

    if (!profile) {
      return NextResponse.json(
        { error: 'الباقة غير موجودة' },
        { status: 404 }
      );
    }

    const finalBatchCode = batchCode?.trim() || 'IMPORT-' + crypto.randomUUID();
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(finalBatchCode))
      return NextResponse.json({ error: 'رمز الدفعة غير صالح.' }, { status: 400 });
    const results = await importVoucherCsv(prisma,
      async (id, tx) => {
        if (!await tx.router.findFirst({where:{id:routerId!,isActive:true,authMode:'radius'},select:{id:true}}))
          throw new ImportFormatError('تغيرت حالة الشبكة.');
        return syncVoucherToRadius(id, undefined, undefined, undefined, tx);
      },
      await file.text(), { batchCode: finalBatchCode, profileId, routerId }, defaultVoucherTypeRaw);
    return NextResponse.json({ success: results.failed === 0, batchCode: finalBatchCode, results });
  } catch (error) {
    if (error instanceof ImportFormatError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: 'تعذّر إكمال استيراد الكروت. راجع الدفعة قبل إعادة المحاولة.' }, { status: 500 });
  }
}
