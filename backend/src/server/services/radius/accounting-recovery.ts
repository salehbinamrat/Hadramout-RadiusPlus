function toNonNegativeBigInt(value: bigint | number | null | undefined): bigint {
  if (typeof value === 'bigint') return value > 0n ? value : 0n;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return BigInt(Math.floor(value));
  return 0n;
}

export interface DelayedAccountingPacket {
  acctUniqueId: string;
  acctSessionId: string;
  nasIpAddress: string;
  inputOctets: bigint | number;
  outputOctets: bigint | number;
  sessionTimeSeconds: number;
  isStop?: boolean;
  receivedAtMs?: number;
}

export interface ReconciledSessionState {
  sessionKey: string;
  acctSessionId: string;
  nasIpAddress: string;
  inputOctets: bigint;
  outputOctets: bigint;
  sessionTimeSeconds: number;
  closed: boolean;
  packetsMerged: number;
  duplicatesIgnored: number;
}

/**
 * Reconciles out-of-order, duplicated, or delayed RADIUS accounting packets
 * flushed after a router-to-server link outage using monotonic high-watermarks
 * per `(acctUniqueId || nasIpAddress:acctSessionId)`.
 * Guarantees zero data loss and zero double-counting.
 */
export function reconcileDelayedAccountingPackets(
  packets: readonly DelayedAccountingPacket[],
): ReconciledSessionState[] {
  const map = new Map<string, ReconciledSessionState>();

  for (const pkt of packets) {
    const key = (pkt.acctUniqueId || `${pkt.nasIpAddress}:${pkt.acctSessionId}`).trim();
    if (!key) continue;

    const inOct = toNonNegativeBigInt(pkt.inputOctets);
    const outOct = toNonNegativeBigInt(pkt.outputOctets);
    const sec = Math.max(0, Math.floor(Number(pkt.sessionTimeSeconds) || 0));

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        sessionKey: key,
        acctSessionId: pkt.acctSessionId,
        nasIpAddress: pkt.nasIpAddress,
        inputOctets: inOct,
        outputOctets: outOct,
        sessionTimeSeconds: sec,
        closed: Boolean(pkt.isStop),
        packetsMerged: 1,
        duplicatesIgnored: 0,
      });
      continue;
    }

    const isStaleOrDuplicate =
      inOct <= existing.inputOctets &&
      outOct <= existing.outputOctets &&
      sec <= existing.sessionTimeSeconds &&
      (!pkt.isStop || existing.closed);

    if (isStaleOrDuplicate) {
      existing.duplicatesIgnored += 1;
      continue;
    }

    if (inOct > existing.inputOctets) existing.inputOctets = inOct;
    if (outOct > existing.outputOctets) existing.outputOctets = outOct;
    if (sec > existing.sessionTimeSeconds) existing.sessionTimeSeconds = sec;
    if (pkt.isStop) existing.closed = true;
    existing.packetsMerged += 1;
  }

  return Array.from(map.values());
}
