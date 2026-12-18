/** Calendar validity is wall-clock duration; it is distinct from cumulative connected time.
 * RFC 2865 §5.27: Session-Timeout is a four-octet unsigned integer in seconds.
 * Keep the existing project convention that a month is exactly 30 days.
 */
export function voucherCalendarDeadlineMs(
  nowMs: number,
  firstLoginMs: number | null,
  expiresMs: number | null,
  validityValue: number,
  validityUnit: string,
): number {
  if (!Number.isFinite(nowMs) ||
      (firstLoginMs !== null && !Number.isFinite(firstLoginMs)) ||
      (expiresMs !== null && !Number.isFinite(expiresMs))) {
    throw new Error('Invalid voucher calendar timestamp');
  }
  // A previously activated voucher retains its persisted deadline; profile edits
  // must not reset the expiration on reconnect.
  if (firstLoginMs !== null && expiresMs !== null) return expiresMs;
  if (!Number.isSafeInteger(validityValue) || validityValue <= 0) {
    throw new Error('Invalid voucher calendar validity');
  }
  let multiplier;
  switch (validityUnit) {
    case 'MINUTES': multiplier = 60; break;
    case 'HOURS': multiplier = 3600; break;
    case 'DAYS': multiplier = 86400; break;
    case 'MONTHS': multiplier = 2592000; break;
    default: throw new Error('Unknown voucher calendar validity unit');
  }
  const seconds = validityValue * multiplier;
  if (!Number.isSafeInteger(seconds) || seconds > 4294967295) {
    throw new Error('Voucher calendar validity exceeds RADIUS timeout range');
  }
  const deadline = (firstLoginMs ?? nowMs) + seconds * 1000;
  if (!Number.isFinite(new Date(deadline).getTime())) {
    throw new Error('Invalid voucher calendar deadline');
  }
  // Explicit earlier expiration (e.g. admin-set expiry) is never extended.
  return expiresMs === null ? deadline : Math.min(deadline, expiresMs);
}
