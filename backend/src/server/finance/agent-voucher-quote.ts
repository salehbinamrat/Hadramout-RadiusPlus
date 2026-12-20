import { allocateCommission } from './distribution-terms';
import { distributionAccess, tree } from '@/server/auth/agent-distribution';
import { parseAdenMonthRange, startOfAdenDayUtc } from './aden-period';
import type { Prisma } from '@prisma/client';
import { agentVoucherQuoteSchema } from '@/features/agents/schemas';

export class AgentQuoteError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export async function readVoucherAgent(tx: Prisma.TransactionClient, agentId: string, lock = false) {
  // Serialize debits and retries for this agent only. Lock the assigned NAS
  // before rechecking its state, without serializing every agent on that NAS.
  if (lock) {
    const [row] = await tx.$queryRaw<Array<{routerId: string | null}>>`
      SELECT routerId FROM agents WHERE id = ${agentId} FOR UPDATE`;
    if (row?.routerId) {
      await tx.$queryRaw`SELECT id FROM nas WHERE id = ${row.routerId} LOCK IN SHARE MODE`;
    }
  }
  if (lock) {
    // The hierarchy can be disabled or repriced concurrently.
    let next = (await tx.agent.findUnique({where:{id:agentId},select:{parentAgentId:true}}))?.parentAgentId;
    for (let i = 0; i < 2 && next; i++) {
      const rows: Array<{parentAgentId:string|null}> = await tx.$queryRaw`SELECT parentAgentId FROM agents WHERE id = ${next} LOCK IN SHARE MODE`;
      next = rows[0]?.parentAgentId;
    }
  }
  const agent = await tx.agent.findUnique({
    where: { id: agentId },
    include: { ...tree, router: { select: { id: true, name: true, authMode: true, isActive: true } } },
  });
  if (!agent?.isActive || !distributionAccess(agent).canIssue) throw new AgentQuoteError(403, 'حساب الوكيل غير متاح.');
  if (!agent.routerId || !agent.router?.isActive || agent.router.authMode !== 'radius') {
    throw new AgentQuoteError(409, 'يحتاج الوكيل إلى راوتر نشط في وضع راديوس.');
  }
  return { ...agent, routerId: agent.routerId, router: agent.router };
}

export async function quoteAgentVouchers(
  tx: Prisma.TransactionClient,
  agent: Awaited<ReturnType<typeof readVoucherAgent>>,
  profileId: string,
  quantity: number,
  acceptedId?: string,
  deferred = false,
) {
  if (acceptedId) {
    await tx.$queryRaw`SELECT id FROM hotspot_profiles WHERE id = ${profileId} LOCK IN SHARE MODE`;
  }
  const profile = await tx.hotspotProfile.findUnique({ where: { id: profileId } });
  const {profileIds} = distributionAccess(agent);
  if (!profile?.isActive || !profile.agentAccess || profile.id !== profileId ||
      (profileIds && !profileIds.includes(profileId))) {
    throw new AgentQuoteError(403, 'الباقة غير متاحة للوكيل حاليًا.');
  }
  if (agent.dailyIssueLimit !== null || agent.monthlyIssueLimit !== null) {
    const now = new Date();
    const month = parseAdenMonthRange(null, now);
    if (!month.valid) throw new AgentQuoteError(409, month.error);
    const [usage] = await tx.$queryRaw<Array<{ today: bigint; monthTotal: bigint }>>`
      SELECT COALESCE(SUM(IF(createdAt >= ${startOfAdenDayUtc(now)}, JSON_EXTRACT(metadata,'$.quantity'), 0)),0) AS today,
             COALESCE(SUM(JSON_EXTRACT(metadata,'$.quantity')),0) AS monthTotal
      FROM activity_logs WHERE userId = ${agent.id} AND action = 'AGENT_GENERATE_VOUCHER'
        AND createdAt >= ${month.startUtc} AND createdAt < ${month.endExclusiveUtc}`;
    if ((agent.dailyIssueLimit !== null && Number(usage.today) + quantity > agent.dailyIssueLimit) ||
        (agent.monthlyIssueLimit !== null && Number(usage.monthTotal) + quantity > agent.monthlyIssueLimit)) {
      throw new AgentQuoteError(409, 'تجاوز الطلب حد الإصدار اليومي أو الشهري.');
    }
  }
  const { costPrice, sellingPrice, resellerFee, commissionBps } = profile;
  if (commissionBps != null && (Math.floor(sellingPrice * commissionBps / 10000) !== resellerFee ||
      sellingPrice - resellerFee !== costPrice)) throw new AgentQuoteError(409, 'راجع تسعير الباقة.');
  const allocation = allocateCommission(agent, resellerFee);
  const { balance, minBalance } = agent;
  if ([costPrice, sellingPrice, resellerFee, minBalance].some(n => n < 0)) {
    throw new AgentQuoteError(409, 'تحتاج أسعار الباقة أو الحد الأدنى إلى مراجعة الإدارة.');
  }
  const totalCost = costPrice * quantity;
  if (deferred && (!agent.creditLimit || !totalCost || agent.creditUsed < 0)) {
    throw new AgentQuoteError(403, 'الشراء الآجل غير متاح لهذا الحساب أو الباقة.');
  }
  const remaining = deferred ? balance : balance - totalCost;
  const after = agent.creditUsed + agent.creditReserved + totalCost;
  if (agent.creditReserved < 0 || agent.balanceReserved < 0) throw new AgentQuoteError(409,'راجع الحجوزات المالية.');
  const deficit = Math.max(0, deferred ? after - agent.creditLimit : minBalance - remaining);
  // Gross margin and the booked commission can differ in older profiles.
  const quote = agentVoucherQuoteSchema.parse({
    id: acceptedId ?? crypto.randomUUID(),
    agentId: agent.id, routerId: agent.routerId, profileId: profile.id, profileName: profile.name,
    version: profile.updatedAt.toISOString(), quantity, sellingPrice, costPrice, resellerFee,
    margin: sellingPrice - costPrice, totalCost, balance, minBalance, remaining, deficit,
    eligible: deficit === 0,
    ...(agent.accrualPoint !== 'ISSUE' ? {accrualPoint:agent.accrualPoint} : {}),
    ...(deferred ? {credit:{limit:agent.creditLimit, used:agent.creditUsed, after,
      ...(agent.creditReserved ? {reserved:agent.creditReserved} : {})}} : {}),
    ...(commissionBps != null ? {commissionBps} : {}),
    ...(allocation.own !== resellerFee ? {allocation} : {}),
  });
  return { quote, profile };
}
