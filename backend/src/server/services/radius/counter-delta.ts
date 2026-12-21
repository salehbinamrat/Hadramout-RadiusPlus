/** No estimate across missing intervals or across a calendar boundary.
 * A reading exactly at midnight closes the preceding day. */
export const adenDay = (at: number) => new Date(at + 10800000).toISOString().slice(0,10);
export type Reading = { at: number; up: string; down: string };
export function counterDelta(previous: Reading | null, current: Reading) {
  if (!previous) return { kind: 'baseline' } as const;
  if (current.at <= previous.at) return { kind: 'duplicate' } as const;
  const day = adenDay(previous.at);
  if (current.at - previous.at > 900000 || day !== adenDay(current.at - 1)) return { kind: 'gap' } as const;
  const up = BigInt(current.up) - BigInt(previous.up);
  const down = BigInt(current.down) - BigInt(previous.down);
  if (up < 0n || down < 0n) return { kind: 'reset' } as const;
  return { kind: 'measured', day, up, down, seconds: (current.at - previous.at) / 1000 } as const;
}
