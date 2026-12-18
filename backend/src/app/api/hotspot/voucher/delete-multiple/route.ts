import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { prisma } from '@/server/db/client';
import { removeBatchVouchersFromMikrotik } from '@/server/services/mikrotik/hotspot-voucher.service';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';

const MAX_DELETE_IDS = 2000;
const DELETE_CHUNK_SIZE = 200;

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

// POST - Delete multiple vouchers safely in bounded chunks under WorkloadGuard
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('vouchers.delete');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const rawIds = body?.voucherIds;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return NextResponse.json({ error: 'مصفوفة معرفات الكروت مطلوبة' }, { status: 400 });
  }

  const uniqueIds = Array.from(
    new Set(
      rawIds
        .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim()),
    ),
  );

  if (uniqueIds.length === 0) {
    return NextResponse.json({ error: 'لا توجد معرفات كروت صالحة للحذف' }, { status: 400 });
  }

  if (uniqueIds.length > MAX_DELETE_IDS) {
    return NextResponse.json(
      { error: `الحد الأقصى للحذف في العملية الواحدة هو ${MAX_DELETE_IDS} كرت لحماية استقرار RADIUS.` },
      { status: 400 },
    );
  }

  const lease = workloadGuard.acquire('voucher_bulk', operatorScope.userId || 'voucher-delete');
  if (!lease.acquired) {
    return NextResponse.json(
      { error: lease.messageAr },
      { status: 429, headers: { 'Retry-After': String(lease.retryAfterSeconds ?? 5) } },
    );
  }

  try {
    const routerScopeFilter =
      operatorScope.allowedRouterIds !== null
        ? { routerId: { in: operatorScope.allowedRouterIds } }
        : {};

    const vouchers = await prisma.hotspotVoucher.findMany({
      where: {
        id: { in: uniqueIds },
        ...routerScopeFilter,
      },
      select: {
        id: true,
        code: true,
        agentId: true,
        routerId: true,
        profile: { select: { name: true } },
      },
      take: MAX_DELETE_IDS,
    });

    if (vouchers.length === 0) {
      return NextResponse.json({
        success: true,
        deleted: 0,
        message: 'لم يتم العثور على كروت مطابقة ضمن صلاحياتك للحذف',
      });
    }

    const scopedIds = vouchers.map((v) => v.id);
    const voucherCodes = vouchers.map((v) => v.code);

    // Chunked DELETE from radcheck (parameterized via Prisma, avoids locking FreeRADIUS auth)
    for (const codeChunk of chunkArray(voucherCodes, DELETE_CHUNK_SIZE)) {
      await prisma.radcheck.deleteMany({
        where: { username: { in: codeChunk } },
      });
    }

    // Chunked DELETE from hotspotVoucher
    let totalDeleted = 0;
    for (const idChunk of chunkArray(scopedIds, DELETE_CHUNK_SIZE)) {
      const res = await prisma.hotspotVoucher.deleteMany({
        where: { id: { in: idChunk } },
      });
      totalDeleted += res.count;
    }

    // Notify agents whose vouchers were deleted
    const agentVouchers = vouchers.filter((v) => v.agentId);
    const agentGrouped = agentVouchers.reduce<Record<string, { count: number; profileName: string }>>(
      (acc, v) => {
        if (v.agentId) {
          if (!acc[v.agentId]) acc[v.agentId] = { count: 0, profileName: v.profile.name };
          acc[v.agentId].count++;
        }
        return acc;
      },
      {},
    );
    for (const [agentId, info] of Object.entries(agentGrouped)) {
      try {
        await createAgentNotificationAndPush(agentId, {
          type: 'voucher_deleted',
          title: 'تم حذف الكرت',
          message: `قامت الإدارة بحذف ${info.count} كرت من باقة ${info.profileName} من حسابك.`,
        });
      } catch (_) {
        /* non-critical */
      }
    }

    // MikroTik local cleanup - batch remove per router
    const routerGroups = new Map<string, string[]>();
    for (const v of vouchers) {
      const rid = v.routerId || 'all';
      if (!routerGroups.has(rid)) routerGroups.set(rid, []);
      routerGroups.get(rid)!.push(v.code);
    }
    for (const [rid, codes] of routerGroups) {
      try {
        if (rid === 'all') {
          const { removeVoucherFromAllMikrotik } = await import(
            '@/server/services/mikrotik/hotspot-voucher.service'
          );
          for (const code of codes) {
            await removeVoucherFromAllMikrotik(code);
          }
        } else {
          for (const codeChunk of chunkArray(codes, DELETE_CHUNK_SIZE)) {
            await removeBatchVouchersFromMikrotik(rid, codeChunk);
          }
        }
      } catch (err) {
        console.error('[DELETE-MULTIPLE] MikroTik cleanup failed for router', rid, err);
      }
    }

    return NextResponse.json({
      success: true,
      deleted: totalDeleted,
      chunksProcessed: Math.ceil(scopedIds.length / DELETE_CHUNK_SIZE),
      message: `تم حذف ${totalDeleted} كرت بنجاح`,
    });
  } catch (error) {
    console.error('Delete multiple vouchers error:', error);
    return NextResponse.json({ error: 'فشل حذف الكروت المحددة' }, { status: 500 });
  } finally {
    lease.release?.();
  }
}
