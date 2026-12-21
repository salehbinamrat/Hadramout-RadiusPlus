import { delayed, commissionRows } from '@/server/finance/agent-accrual';
import { distributionAccess } from '@/server/auth/agent-distribution';
import { availableVouchers } from '@/server/services/voucher-availability';
import { randomInt } from 'node:crypto';
import { reserveFreeCodes, retryVoucherIssue } from '@/server/services/voucher-issue';
import { snapshotVoucherPrices } from '@/server/finance/historical-pricing';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { syncVoucherToRadius } from '@/server/services/radius/hotspot-sync.service';
import { isDeepStrictEqual } from 'node:util';
import { AgentQuoteError, quoteAgentVouchers, readVoucherAgent } from '@/server/finance/agent-voucher-quote';
import { nowWIB } from '@/lib/timezone';
import { parseBody, parseQuery } from '@/lib/parse-body';
import { agentQuoteQuerySchema, generateVoucherSchema } from '@/features/agents/schemas';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';
import { notifyAfterCommit } from '@/server/services/notifications/after-commit';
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

function failure(error: unknown) {
  if (error instanceof AgentQuoteError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof Error && 'code' in error && error.code === 'VALIDATION') {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  console.error('تعذر إتمام طلب كروت الوكيل.');
  return NextResponse.json({ error: 'تعذّر إتمام الطلب. أعد المحاولة بنفس العرض.' }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAgentAuth(request, 'quote');
    if (!auth.authorized) return auth.response;
    const query = parseQuery(new URL(request.url).searchParams, agentQuoteQuerySchema);
    if (query.error) return query.error;
    const agent = await readVoucherAgent(prisma, auth.agentId);
    const { quote } = await quoteAgentVouchers(prisma, agent, query.data.profileId, query.data.quantity, undefined, query.data.payment === 'CREDIT');
    return NextResponse.json({ quote }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAgentAuth(request, 'issue');
    if (!auth.authorized) return auth.response;
    const parsed = await parseBody(request, generateVoucherSchema);
    if (parsed.error) return parsed.error;
    const { agentId } = auth;
    const { profileId, quantity, codeLength, codeType, prefix, voucherType, quote: accepted } = parsed.data;
    if (!accepted) throw new AgentQuoteError(409, 'حدّث التطبيق وراجع عرض السعر قبل الإصدار.');
    if (parsed.data.agentId !== agentId || accepted.agentId !== agentId || accepted.profileId !== profileId || accepted.quantity !== quantity) {
      throw new AgentQuoteError(409, 'عرض السعر لا يطابق طلب الإصدار.');
    }
    if (prefix.length >= codeLength) throw new AgentQuoteError(400, 'يجب أن تكون البادئة أقصر من طول الرمز.');
    const options = { codeLength, codeType, prefix, voucherType };
    const receiptId = 'agent_issue_' + accepted.id;
    const batchCode = 'AGENT-' + accepted.id;

    const choices = new Map<string, string>();
    const issue = () => prisma.$transaction(async (tx) => {
      const agent = await readVoucherAgent(tx, agentId, true);
      const {profileIds} = distributionAccess(agent);
      if (profileIds && !profileIds.includes(profileId)) throw new AgentQuoteError(403,'الباقة غير متاحة.');
      const receipt = await tx.activityLog.findUnique({ where: { id: receiptId } });
      if (receipt) {
        // A lost response must not create another batch, even if the balance
        // has since been replenished or the profile repriced.
        const info = JSON.parse(receipt.metadata ?? 'null');
        if (receipt.action !== 'AGENT_GENERATE_VOUCHER' || info?.agentId !== agentId ||
            agent.routerId !== accepted.routerId || !isDeepStrictEqual(info.quote, accepted) ||
            !isDeepStrictEqual(info.options, options)) {
          throw new AgentQuoteError(409, 'استُخدم هذا العرض مسبقًا لطلب مختلف.');
        }
        const vouchers = await tx.hotspotVoucher.findMany({
          where: {
            agentId, routerId: agent.routerId, profileId, batchCode, status: 'WAITING',
            ...(info.voucherIds ? { id: { in: info.voucherIds } } : {}),
          },
        });
        if (vouchers.length !== quantity || (await availableVouchers(tx, vouchers)).length !== quantity) {
          throw new AgentQuoteError(409, 'تم إصدار الدفعة وتغيّرت حالة كروتها. راجع سجل الكروت.');
        }
        return { agent, vouchers, quote: accepted, profile: info.profile, replayed: true };
      }

      const { profile, quote } = await quoteAgentVouchers(tx, agent, profileId, quantity, accepted.id, !!accepted.credit);
      if (!isDeepStrictEqual(quote, accepted)) {
        throw new AgentQuoteError(409, 'تغيّر الرصيد أو شروط الباقة. راجع العرض الجديد قبل الإصدار.');
      }
      if (!quote.eligible) throw new AgentQuoteError(409, quote.credit ? 'تجاوز حد الائتمان.' : 'الرصيد بعد الخصم أقل من الحد الأدنى.');
      const reserve = delayed(quote.accrualPoint);
      if (!quote.credit && reserve && agent.balanceReserved + quote.totalCost > 2147483647)
        throw new AgentQuoteError(409,'تجاوزت حدود المبالغ المحجوزة.');
      const debit = await tx.agent.updateMany({
        where: {
          id: agentId, isActive: true, routerId: agent.routerId, minBalance: quote.minBalance,
          ...(quote.credit ? { creditLimit: quote.credit.limit, creditUsed: quote.credit.used, creditReserved:quote.credit.reserved ?? 0 }
            : {balance: { equals: quote.balance, gte: quote.totalCost + quote.minBalance }}),
        },
        data: quote.credit
          ? (reserve ? {creditReserved:{increment:quote.totalCost}} : {creditUsed:{increment:quote.totalCost}})
          : {balance:{decrement:quote.totalCost},...(reserve && {balanceReserved:{increment:quote.totalCost}})},
      });
      if (debit.count !== 1) throw new AgentQuoteError(409, 'تغيّر الرصيد. راجع عرض السعر.');

      const groupPrefix = 'hotspot-' + profile.name.toLowerCase().replace(/[^a-z0-9]/g, '') + '-';
      if (groupPrefix.length + codeLength > 64) throw new AgentQuoteError(400, 'اسم مجموعة الباقة مع رقم الكرت طويل جدًا.');
      await reserveFreeCodes(tx, choices, quantity, groupPrefix,
        () => generateVoucherCode(codeLength, prefix, codeType));
      const vouchers = [];
      for (const code of choices.values()) {
        let password: string | null = null;
        if (voucherType === 'different') {
          do { password = generateVoucherCode(codeLength, '', codeType); } while (password === code);
        }
        const voucher = await tx.hotspotVoucher.create({
          data: {
            id: crypto.randomUUID(), code, profileId, routerId: agent.routerId,
            agentId, batchCode, status: 'WAITING', voucherType, codeType, password,
            settlementPoint:quote.accrualPoint ?? 'ISSUE',fundingSource:quote.credit?'CREDIT':'WALLET',
            settledAt:reserve ? null : new Date(),
            ...snapshotVoucherPrices({...profile,resellerFee:quote.resellerFee}),
          },
        });
        await tx.agentSale.createMany({data:commissionRows(agent,voucher,profile.name,quote.resellerFee,reserve,nowWIB())});
        await syncVoucherToRadius(voucher.id, undefined, profile.groupProfile || profile.name, undefined, tx);
        vouchers.push(voucher);
      }

      const fields = { id: true, updatedAt: true } as const;
      const template = (profile.voucherTemplateId && await tx.voucherTemplate.findFirst({
        where: { id: profile.voucherTemplateId, isActive: true }, select: fields,
      })) || await tx.voucherTemplate.findFirst({
        where: { isActive: true, isDefault: true }, orderBy: { id: 'asc' }, select: fields,
      }) || await tx.voucherTemplate.findFirst({
        where: { isActive: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: fields,
      });
      const issuedProfile = {
        name: profile.name, sellingPrice: quote.sellingPrice, costPrice: quote.costPrice,
        resellerFee: quote.resellerFee, validityValue: profile.validityValue,
        validityUnit: profile.validityUnit, speed: profile.speed,
        usageQuota: profile.usageQuota != null ? Number(profile.usageQuota) : null,
        usageDuration: profile.usageDuration,
      };
      const { role, principal, distributor } = distributionAccess(agent);
      await tx.activityLog.create({ data: {
        id: receiptId, userId: agentId, username: agent.name, userRole: 'AGENT', action: 'AGENT_GENERATE_VOUCHER',
        description: `أصدر الوكيل ${quantity} كرت من باقة ${profile.name}`, module: 'agent',
        metadata: JSON.stringify({
          issuanceTemplate: template ? { id: template.id, version: template.updatedAt.toISOString() } : null,
          principal: {id: principal.id, name: principal.name},
          distributor: distributor && {id: distributor.id, name: distributor.name},
          creator: { id: agentId, name: agent.name, role }, voucherIds: vouchers.map(v => v.id),
          agentId, batchCode, quantity, costPrice: quote.totalCost, newBalance: quote.remaining,
          profileName: profile.name, quote, options, profile: issuedProfile,
          scope: { routerId: agent.routerId },
        }),
      } });
      for (const [recipient, share] of [
        [agent.parentAgent, quote.allocation?.parent],
        [agent.parentAgent?.parentAgent, quote.allocation?.principal],
      ] as const) {
        if (!recipient || !share || reserve) continue;
        await tx.activityLog.create({ data: {
          userId:recipient.id, username:recipient.name, userRole:'AGENT', module:'agent',
          action:'AGENT_COMMISSION_SHARE', description:'حصة من عمولة إصدار تابع',
          metadata:JSON.stringify({routerId:agent.routerId, creatorId:agent.id, quantity,
            amount:share*quantity, batchCode, profileName:profile.name}),
        }});
      }
      return { agent, vouchers, quote, profile: issuedProfile, replayed: false };
    }, { isolationLevel: 'ReadCommitted', timeout: 30000 });

    const { agent, profile, vouchers, quote, replayed } = await retryVoucherIssue(issue);
    const totalCost = quote.totalCost;
    if (!replayed) {
      const notices: Array<() => Promise<unknown>> = [
        () => createAgentNotificationAndPush(agentId, {
          type: 'voucher_generated',
          title: 'تم إنشاء الكروت بنجاح',
          message: delayed(quote.accrualPoint) ? `حُجز ${totalCost} ر.ي حتى ${quote.accrualPoint==='SALE'?'البيع':'التفعيل'}.`
            : quote.credit ? `إصدار آجل بمبلغ ${totalCost} ر.ي. المديونية ${quote.credit.used+totalCost} ر.ي.` : `تم إنشاء ${quantity} كرت لباقة ${profile.name}. التكلفة: ${totalCost.toLocaleString('en-US')}. الرصيد المتبقي: ${quote.remaining.toLocaleString('en-US')}`,
        }),
        () => createAdminNotification({
          data: {
            id: crypto.randomUUID(),
            type: 'agent_voucher_generated',
            title: 'إصدار كروت الوكيل',
            message: `${agent.name} أصدر ${quantity} كرت من باقة ${profile.name} بمبلغ ${totalCost.toLocaleString('en-US')}`,
            link: '/admin/hotspot/agent',
            createdAt: nowWIB(),
          },
        }),
      ];
      if (!quote.credit && quote.remaining < agent.minBalance * 1.2) {
        notices.push(() => createAgentNotificationAndPush(agentId, {
          type: 'low_balance',
          title: 'انخفاض الرصيد',
          message: `رصيدك الحالي: ${quote.remaining.toLocaleString('en-US')} ر.ي. يرجى شحن الرصيد للاستمرار في توليد الكروت.`,
        }));
      }
      const outcome = await notifyAfterCommit(notices);
      if (outcome !== 'settled') console.warn('[AgentIssue] Notification delivery', outcome);
    }
    return NextResponse.json({
      success: true, replayed, quote,
      vouchers: vouchers.sort((a, b) => a.id.localeCompare(b.id)).map((v) => ({
        ...v,
        password: ['username_only','username-only'].includes(v.voucherType) ? '' : v.voucherType === 'different' ? v.password : v.code,
        profileName: profile.name,
        sellingPrice: v.snapshotSellingPrice,
        resellerFee: v.snapshotResellerFee,
        validityValue: profile.validityValue,
        validityUnit: profile.validityUnit,
        validity: `${profile.validityValue} ${profile.validityUnit}`,
        speed: profile.speed,
        usageQuota: profile.usageQuota,
        usageDuration: profile.usageDuration,
        routerName: agent.router.name,
      })),
      batchCode, profile, cost: totalCost, newBalance: quote.remaining,
      message: quote.credit ? `إصدار آجل بمبلغ ${totalCost} ر.ي` : `${vouchers.length} كرت. المبلغ المخصوم ${totalCost}`,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return failure(error);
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
