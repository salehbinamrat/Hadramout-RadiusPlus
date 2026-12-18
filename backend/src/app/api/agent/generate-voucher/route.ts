import { randomInt } from 'node:crypto';
import { snapshotVoucherPrices } from '@/server/finance/historical-pricing';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { syncVoucherToRadius } from '@/server/services/radius/hotspot-sync.service';
import { logActivity } from '@/server/services/activity-log.service';
import { nowWIB } from '@/lib/timezone';
import { parseBody } from '@/lib/parse-body';
import { generateVoucherSchema } from '@/features/agents/schemas';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';

// Code type definitions (same as admin)
const CODE_TYPES: Record<string, { chars: string }> = {
  'alpha-upper': { chars: 'ABCDEFGHJKLMNPQRSTUVWXYZ' },
  'alpha-lower': { chars: 'abcdefghjklmnpqrstuvwxyz' },
  'alpha-mixed': { chars: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjklmnpqrstuvwxyz' },
  'numeric': { chars: '123456789' },
  'alphanumeric-upper': { chars: 'ABCDEFGHJKLMNPQRSTUVWXYZ123456789' },
  'alphanumeric-lower': { chars: 'abcdefghjklmnpqrstuvwxyz123456789' },
  'alphanumeric-mixed': { chars: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjklmnpqrstuvwxyz123456789' },
};

// POST - Generate voucher by agent
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAgentAuth(request);
    if (!auth.authorized) return auth.response;

    const parsed = await parseBody(request, generateVoucherSchema);
    if (parsed.error) return parsed.error;
    // Use agentId from JWT — ignore any agentId from request body
    const agentId = auth.agentId;
    const { profileId, quantity, codeLength, codeType, prefix, voucherType } = parsed.data;

    // Verify agent and get router info
    const agent = await prisma.agent.findUnique({
      where: { id: agentId },
      include: {
        router: {
          select: {
            id: true,
            name: true,
            nasname: true, authMode: true, isActive: true,
          },
        },
      },
    });

    if (!agent || !agent.isActive) {
      return NextResponse.json(
        { error: 'Agent not found or inactive' },
        { status: 403 }
      );
    }

    if (!agent.routerId || !agent.router?.isActive || agent.router.authMode !== 'radius') {
      return NextResponse.json(
        { error: 'يحتاج الوكيل إلى راوتر نشط في وضع راديوس.' },
        { status: 400 }
      );
    }

    // Verify profile and check agentAccess
    const profile = await prisma.hotspotProfile.findUnique({
      where: { id: profileId },
    });

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    if (!profile.agentAccess) {
      return NextResponse.json(
        { error: 'This profile is not available for agents' },
        { status: 403 }
      );
    }

    // Calculate total cost (costPrice per voucher)
    const totalCost = profile.costPrice * quantity;

    if (agent.balance < totalCost) {
      return NextResponse.json(
        { 
          error: 'Insufficient balance', 
          required: totalCost,
          current: agent.balance,
          deficit: totalCost - agent.balance
        },
        { status: 400 }
      );
    }

    if (agent.balance - totalCost < agent.minBalance) {
      return NextResponse.json(
        { 
          error: `Balance cannot go below minimum balance of ${agent.minBalance}`,
          required: totalCost + agent.minBalance,
          current: agent.balance
        },
        { status: 400 }
      );
    }

    // Generate batch code: AGENTNAME-TIMESTAMP
    const batchCode = `${agent.name.toUpperCase().replace(/[^A-Z0-9]/g, '')}-${Date.now()}`;
    
    // ─── ATOMIC: balance check + voucher creation + balance decrement ──────────
    // All in a single $transaction to prevent:
    //   1. Double voucher generation under concurrent requests
    //   2. Voucher creation without balance decrement (if crash between)
    //   3. Balance going below minBalance under concurrent requests
    const vouchers: any[] = [];

    const result = await prisma.$transaction(async (tx) => {
      // Atomic conditional balance check + decrement in one operation
      // Only decrements if balance >= totalCost AND balance - totalCost >= minBalance
      const balanceResult = await tx.agent.updateMany({
        where: {
          id: agentId, isActive: true, routerId: agent.routerId, minBalance: agent.minBalance,
          balance: { gte: totalCost + (agent.minBalance || 0) },
        },
        data: {
          balance: { decrement: totalCost },
        },
      });

      if (balanceResult.count === 0) {
        // Balance insufficient or would go below minBalance
        throw new Error('BALANCE_INSUFFICIENT');
      }

      // Generate vouchers — only if balance was successfully decremented
      for (let i = 0; i < quantity; i++) {
        const code = generateVoucherCode(codeLength, prefix, codeType);
        let password:string|null=null;
        if (voucherType==='different') {
          do { password=generateVoucherCode(codeLength,'',codeType); } while (password===code);
        }
        const voucher = await tx.hotspotVoucher.create({
          data: {
            id: crypto.randomUUID(),
            code,
            profileId: profile.id,
            routerId: agent.routerId,
            agentId: agentId,
            batchCode: batchCode,
            status: 'WAITING',
            voucherType,
            codeType,
            password,
            ...snapshotVoucherPrices(profile),
          },
        });
        await tx.agentSale.create({ data: {
          id: 'sale_' + voucher.id, agentId, voucherCode: voucher.code,
          profileName: profile.name, amount: voucher.snapshotResellerFee!, createdAt: nowWIB(),
        } });
        await syncVoucherToRadius(voucher.id, undefined, profile.groupProfile || profile.name, undefined, tx);
        vouchers.push(voucher);
      }

      return { vouchers };
    }, { timeout: 30000 }).catch((err: any) => {
      if (err?.message === 'BALANCE_INSUFFICIENT') {
        return { insufficientBalance: true as const };
      }
      throw err;
    });

    if ('insufficientBalance' in result) {
      return NextResponse.json(
        {
          error: 'Insufficient balance or balance would go below minimum',
          required: totalCost + (agent.minBalance || 0),
          current: agent.balance,
        },
        { status: 400 }
      );
    }

    // Central RADIUS Policy (P0): Vouchers live exclusively in central RADIUS (never copied to MikroTik /ip/hotspot/user).

    const updatedAgent = await prisma.agent.findUnique({
      where: { id: agentId },
      select: { balance: true },
    });

    try {
    await createAgentNotificationAndPush(agentId, {
      type: 'voucher_generated',
      title: 'تم إنشاء الكروت بنجاح',
      message: `تم إنشاء ${quantity} كرت لباقة ${profile.name}. التكلفة: ${totalCost.toLocaleString('en-US')}. الرصيد المتبقي: ${(updatedAgent?.balance || 0).toLocaleString('en-US')}`,
    });

    // Create notification for admin about agent voucher generation
    await createAdminNotification({
      data: {
        id: Math.random().toString(36).substring(2, 15),
        type: 'agent_voucher_generated',
        title: 'إصدار كروت الوكيل',
        message: `${agent.name} أصدر ${quantity} كرت من باقة ${profile.name} بمبلغ ${totalCost.toLocaleString('en-US')})`,
        link: '/admin/hotspot/agent',
        createdAt: nowWIB(),
      },
    });

    // Check if balance is low (below minimum + 20%)
    const lowBalanceThreshold = agent.minBalance * 1.2;
    if ((updatedAgent?.balance || 0) < lowBalanceThreshold) {
      await createAgentNotificationAndPush(agentId, {
        type: 'low_balance',
        title: 'انخفاض الرصيد',
        message: `رصيدك الحالي: ${(updatedAgent?.balance || 0).toLocaleString('en-US')} ر.ي. يرجى شحن الرصيد للاستمرار في توليد الكروت.`,
      });
    }

    } catch { console.warn('تعذر إرسال إشعار بعد إصدار الكروت'); }

    // Log activity
    try {
      await logActivity({
        username: agent.name,
        userRole: 'AGENT',
        action: 'AGENT_GENERATE_VOUCHER',
        description: `Agent ${agent.name} generated ${quantity} vouchers (${profile.name})`,
        module: 'agent',
        status: 'success',
        metadata: {
          agentId: agent.id,
          quantity,
          profileName: profile.name,
          costPrice: totalCost,
          newBalance: updatedAgent?.balance || 0,
          batchCode,
        },
      });
    } catch (logError) {
      console.error('Activity log error:');
    }

    const validity = `${profile.validityValue} ${profile.validityUnit}`;
    return NextResponse.json({
      success: true,
      vouchers: vouchers.map((v) => ({
        ...v,
        password: ['username_only','username-only'].includes(v.voucherType) ? '' : v.voucherType === 'different' ? v.password : v.code,
        voucherType: v.voucherType,
        profileName: profile.name,
        sellingPrice: v.snapshotSellingPrice,
        resellerFee: v.snapshotResellerFee,
        validityValue: profile.validityValue,
        validityUnit: profile.validityUnit,
        validity,
        speed: profile.speed,
        usageQuota: profile.usageQuota != null ? Number(profile.usageQuota) : null,
        usageDuration: profile.usageDuration,
        routerName: agent.router?.name ?? null,
      })),
      batchCode,
      profile: { name: profile.name, sellingPrice: profile.sellingPrice, costPrice: profile.costPrice, resellerFee: profile.resellerFee },
      cost: totalCost,
      newBalance: updatedAgent?.balance || 0,
      message: `${vouchers.length} كرت. المبلغ المخصوم ${totalCost}`,
    });
  } catch (error) {
    console.error('Generate voucher error:');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

function generateVoucherCode(length: number = 6, prefix: string = '', codeType: string = 'alpha-upper'): string {
  const chars = CODE_TYPES[codeType]?.chars || CODE_TYPES['alpha-upper'].chars;
  // length is the TOTAL code length including prefix
  const randomLength = Math.max(1, length - prefix.length);
  let code = prefix;
  for (let i = 0; i < randomLength; i++) {
    code += chars.charAt(randomInt(chars.length));
  }
  return code;
}
