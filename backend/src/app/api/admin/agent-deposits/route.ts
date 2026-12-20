import { manualDepositScope } from '@/server/auth/agent-deposit-scope';
import { buildOperatorScope, canAccessRouter } from '@/server/auth/tenant-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { nowWIB } from '@/lib/timezone';
import { requirePermission } from '@/server/middleware/api-auth';
import type { Prisma } from '@prisma/client';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';

/**
 * GET /api/admin/agent-deposits
 * List agent deposits. Intended for admin verification page.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission('invoices.approve');
    if (!auth.authorized) return auth.response;

    const { searchParams } = new URL(request.url);
    const status = (searchParams.get('status') || 'ALL').toUpperCase();

    const where = manualDepositScope(await resolveSessionOperatorScope(auth.session));
    if (!where) return NextResponse.json({ error: 'لا توجد صلاحية لهذا النطاق.' }, { status: 403 });

    if (status !== 'ALL') {
      where.status = status;
    }

    const deposits = await prisma.agentDeposit.findMany({
      where,
      include: {
        agent: {
          select: {
            id: true,
            name: true,
            phone: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return NextResponse.json({
      success: true,
      deposits,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    console.error('Get admin agent deposits failed');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/agent-deposits
 * Approve or reject a pending manual agent deposit request.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await requirePermission('invoices.approve');
    if (!auth.authorized) return auth.response;

    const body = await request.json();
    const { depositId, action } = body as { depositId?: string; action?: 'approve' | 'reject' };

    if (typeof depositId !== 'string' || !depositId || !action) {
      return NextResponse.json({ error: 'depositId and action are required' }, { status: 400 });
    }

    if (!['approve', 'reject'].includes(action)) {
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    const scope = await resolveSessionOperatorScope(auth.session);
    const where = manualDepositScope(scope);
    if (!where) return NextResponse.json({ error: 'لا توجد صلاحية لهذا النطاق.' }, { status: 403 });
    const deposit = await prisma.agentDeposit.findFirst({
      where: { id: depositId, ...where },
      include: { agent: { select: { name: true, routerId: true } } },
    });

    if (!deposit || !canAccessRouter(scope, deposit.agent.routerId)) {
      return NextResponse.json({ error: 'الإيداع اليدوي غير موجود' }, { status: 404 });
    }

    if (deposit.status !== 'PENDING') {
      return NextResponse.json({ error: 'تمت معالجة هذا الطلب مسبقًا' }, { status: 400 });
    }

    const targetBankLabel = deposit.targetBankName || 'manual';

    // Serialize with actor/agent transfers, then compare the reviewed amount
    // and attachment again before either decision changes the deposit.
    const claim = async (tx: Prisma.TransactionClient, data: Prisma.agentDepositUpdateManyMutationInput) => {
      await tx.$queryRaw`SELECT id FROM admin_users WHERE id = ${auth.userId} LOCK IN SHARE MODE`;
      await tx.$queryRaw`SELECT id FROM agents WHERE id = ${deposit.agentId} FOR UPDATE`;
      const actor = await tx.adminUser.findUnique({
        where: { id: auth.userId },
        select: { id: true, role: true, isActive: true, areaId: true, collectorRouterIds: true },
      });
      if (!actor || actor.role !== scope.role) return { count: 0 };
      const live = manualDepositScope(buildOperatorScope(actor));
      if (!live) return { count: 0 };
      return tx.agentDeposit.updateMany({
        where: { ...live, id: depositId, status: 'PENDING', agentId: deposit.agentId,
          amount: deposit.amount, receiptImage: deposit.receiptImage, updatedAt: deposit.updatedAt },
        data,
      });
    };

    if (action === 'approve') {
      // ─── ATOMIC: updateMany with status condition + balance increment ─────────
      // Prevents double-approval under concurrent requests.
      const result = await prisma.$transaction(async (tx) => {
        // Atomic conditional update — only succeeds if status is still PENDING
        const claimResult = await claim(tx, { status: 'PAID', paidAt: nowWIB() });

        if (claimResult.count === 0) {
          return { alreadyProcessed: true as const };
        }

        // Increment agent balance — only if we claimed the deposit
        const updatedAgent = await tx.agent.update({
          where: { id: deposit.agentId },
          data: {
            balance: {
              increment: deposit.amount,
            },
          },
        });

        // ─── Record in Keuangan ledger (atomic with balance update) ────────────
        let depositCategory = await tx.transactionCategory.findFirst({
          where: { name: 'Deposit Agent' },
        });
        if (!depositCategory) {
          depositCategory = await tx.transactionCategory.create({
            data: {
              id: Math.random().toString(36).substring(2, 15),
              name: 'Deposit Agent',
              type: 'INCOME',
              description: 'إيداع رصيد وكيل',
            },
          });
        }
        await tx.transaction.create({
          data: {
            id: Math.random().toString(36).substring(2, 15),
            categoryId: depositCategory.id,
            amount: deposit.amount,
            type: 'INCOME',
            description: `Deposit agent ${deposit.agent.name} (admin approve)`,
            reference: `AGENT-DEPOSIT-ADMIN-${depositId}`,
            notes: `Agent: ${deposit.agent.name}, Bank: ${targetBankLabel}`,
            createdAt: nowWIB(),
            createdBy: auth.userId,
          },
        });

        return { alreadyProcessed: false as const, updatedAgent };
      });

      if (result.alreadyProcessed) {
        return NextResponse.json(
          { error: 'تمت معالجة هذا الطلب مسبقًا' },
          { status: 409 }
        );
      }

      // Send agent notification + push after transaction commits
      await createAgentNotificationAndPush(deposit.agentId, {
        type: 'deposit_success',
        title: 'تمت الموافقة على الإيداع',
        message: `شحن رصيد يدوي ${deposit.amount.toLocaleString('en-US')} تمت الموافقة. الرصيد الجديد: ${result.updatedAgent!.balance.toLocaleString('en-US')}`,
      }).catch(() => console.error('Agent notice unavailable'));

      // Admin bell + FCM to the admin app, sent after the transaction commits so the push never blocks it
      await createAdminNotification({
        data: {
          id: Math.random().toString(36).substring(2, 15),
          type: 'agent_deposit_approved',
          title: 'تمت الموافقة على إيداع الوكيل',
          message: `تمت الموافقة على طلب إيداع الوكيل ${deposit.agent.name} بمبلغ ${deposit.amount.toLocaleString('en-US')} ر.ي (${targetBankLabel})`,
          link: '/admin/hotspot/agent/deposits',
          createdAt: nowWIB(),
        },
      }).catch(() => console.error('Admin notice unavailable'));

      return NextResponse.json({
        success: true,
        message: 'تم اعتماد إيداع الوكيل بنجاح',
        agent: { id: result.updatedAgent!.id, balance: result.updatedAgent!.balance },
      });
    }

    // ─── REJECT: atomic conditional update ─────────────────────────────────────
    const claimResult = await prisma.$transaction(tx => claim(tx, { status: 'CANCELLED' }));

    if (claimResult.count === 0) {
      return NextResponse.json(
        { error: 'تمت معالجة هذا الطلب مسبقًا' },
        { status: 409 }
      );
    }

    await createAgentNotificationAndPush(deposit.agentId, {
      type: 'deposit_rejected',
      title: 'تم رفض الإيداع',
      message: `تم رفض طلب الشحن اليدوي بمبلغ ${deposit.amount.toLocaleString('en-US')} ر.ي من قبل الإدارة`,
    }).catch(() => console.error('Agent notice unavailable'));

    await createAdminNotification({
      data: {
        id: Math.random().toString(36).substring(2, 15),
        type: 'agent_deposit_rejected',
        title: 'تم رفض إيداع الوكيل',
        message: `تم رفض طلب إيداع الوكيل ${deposit.agent.name} بمبلغ ${deposit.amount.toLocaleString('en-US')} ر.ي (${targetBankLabel})`,
        link: '/admin/hotspot/agent/deposits',
        createdAt: nowWIB(),
      },
    }).catch(() => console.error('Admin notice unavailable'));

    return NextResponse.json({
      success: true,
      message: 'تم رفض الإيداع',
      deposit: { id: depositId, status: 'CANCELLED' },
    });
  } catch {
    console.error('Update admin agent deposit status failed');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
