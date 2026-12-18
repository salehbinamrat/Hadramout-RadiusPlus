import { snapshotVoucherPrices } from '@/server/finance/historical-pricing';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope, canAccessRouter, sanitizeCsvCell } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { syncVoucherToRadius } from '@/server/services/radius/hotspot-sync.service';
import { normalizeVoucherCreationMode } from '@/lib/voucher-creation-mode';
import { normalizeVoucherUsername } from '@/lib/voucher-login-policy';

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

    const formData = await request.formData();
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
    const defaultVoucherTypeRaw = (formData.get('voucherType') as string | null) || 'same';
    const defaultVoucherType = normalizeVoucherCreationMode(defaultVoucherTypeRaw) || 'same';

    if (!file || !profileId) {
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

    const text = await file.text();
    const lines = text.split(/\r?\n/).filter(line => line.trim());

    if (lines.length < 2) {
      return NextResponse.json(
        { error: 'ملف CSV فارغ أو غير صالح' },
        { status: 400 }
      );
    }

    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());

    // Required column
    if (!headers.includes('code')) {
      return NextResponse.json(
        { error: 'العمود المطلوب code غير موجود في ملف CSV' },
        { status: 400 }
      );
    }

    // Process data rows
    const results = {
      success: 0,
      failed: 0,
      errors: [] as any[],
    };

    // Generate batch code if not provided
    const finalBatchCode = batchCode || `IMPORT-${Date.now()}`;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      try {
        // Parse CSV line (handle quoted values and empty middle columns)
        const values: string[] = [];
        let current = '';
        let inQuotes = false;
        for (let c = 0; c < line.length; c++) {
          const ch = line[c];
          if (ch === '"') {
            if (inQuotes && line[c + 1] === '"') {
              current += '"';
              c++;
            } else {
              inQuotes = !inQuotes;
            }
          } else if (ch === ',' && !inQuotes) {
            values.push(current.trim());
            current = '';
          } else {
            current += ch;
          }
        }
        values.push(current.trim());

        const rowData: Record<string, string> = {};
        headers.forEach((header, index) => {
          rowData[header] = values[index] ?? '';
        });

        const code = normalizeVoucherUsername(rowData.code || '');
        if (!code) {
          results.failed++;
          results.errors.push({
            line: i + 1,
            code: 'unknown',
            error: 'رمز الكرت مفقود',
          });
          continue;
        }

        const existingVoucher = await prisma.hotspotVoucher.findUnique({
          where: { code },
        });

        if (existingVoucher) {
          results.failed++;
          results.errors.push({
            line: i + 1,
            code,
            error: 'رمز الكرت موجود مسبقاً',
          });
          continue;
        }

        const rawRowType = rowData.vouchertype || rowData.voucher_type || rowData.loginmode || '';
        const rawPassword = rowData.password ?? '';
        let resolvedType = rawRowType
          ? normalizeVoucherCreationMode(rawRowType)
          : null;

        if (!resolvedType) {
          if (rawPassword && rawPassword !== code) {
            resolvedType = 'different';
          } else {
            resolvedType = defaultVoucherType;
          }
        }

        const storedPassword =
          resolvedType === 'different'
            ? (rawPassword || code)
            : null;

        const newVoucher = await prisma.hotspotVoucher.create({
          data: {
            id: crypto.randomUUID(),
            code,
            password: storedPassword,
            voucherType: resolvedType,
            batchCode: finalBatchCode,
            profileId: profileId,
            routerId: routerId || null,
            status: 'WAITING',
            ...snapshotVoucherPrices(profile),
          },
        });

        // Sync to RADIUS (central source of truth)
        try {
          await syncVoucherToRadius(newVoucher.id);
        } catch (radiusError) {
          console.error(`RADIUS sync error for ${newVoucher.code}:`, radiusError);
        }

        // Central RADIUS Policy (P0): Imported vouchers are managed centrally by FreeRADIUS (never written to MikroTik /ip/hotspot/user).

        results.success++;
      } catch (error: any) {
        console.error(`Error processing line ${i + 1}:`, error);
        results.failed++;
        results.errors.push({
          line: i + 1,
          code: line.split(',')[0] || 'unknown',
          error: error.message || 'Unknown error',
        });
      }
    }

    return NextResponse.json({
      success: true,
      batchCode: finalBatchCode,
      results,
    });
  } catch (error) {
    console.error('Import error:', error);
    return NextResponse.json(
      { error: 'تعذر استيراد الكروت' },
      { status: 500 }
    );
  }
}
