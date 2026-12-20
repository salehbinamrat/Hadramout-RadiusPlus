// Map only the public voucher list contract. Raw SQL alias columns may contain
// bigint values; never spread the raw row into a JSON response.
export function mapVoucherListRow(v: Record<string, any>) {
  const quota = v['profile.usageQuota'];
  return {
    id: v.id, code: v.code, password: v.password,
    profileId: v.profileId, routerId: v.routerId, agentId: v.agentId,
    voucherType: v.voucherType, codeType: v.codeType, status: v.status,
    createdAt: v.createdAt, updatedAt: v.updatedAt, batchCode: v.batchCode,
    pausedAt: v.pausedAt ?? null, pauseRevision: v.pauseRevision ?? 0,
    pauseFreeze: Boolean(Number(v.pauseFreeze)), disconnectState: v.disconnectState ?? null,
    pauseLeaseUntil: v.pauseLeaseUntil ?? null,
    frozenMs: v.pauseDeadline && v.pausedAt && Number(v.pauseFreeze)
      ? Math.max(0, new Date(v.pauseDeadline).getTime() - new Date(v.pausedAt).getTime()) : null,
    expiresAt: v.expiresAt, firstLoginAt: v.firstLoginAt,
    lastUsedBy: v.lastUsedBy, orderId: v.orderId,
    profile: {
      name: v['profile.name'],
      sellingPrice: v['profile.sellingPrice'],
      validityValue: v['profile.validityValue'],
      validityUnit: v['profile.validityUnit'],
      usageQuota: quota == null ? null : Number(quota),
      usageDuration: v['profile.usageDuration'],
    },
    router: v['router.id'] ? { id: v['router.id'], name: v['router.name'], shortname: v['router.shortname'] } : null,
    agent: v['agent.id'] ? { id: v['agent.id'], name: v['agent.name'], phone: v['agent.phone'] } : null,
  };
}
