// Bound radclient work per backend process. The shared SQL lease still arbitrates
// between workers. Expiry/pause is durable before dispatch; later Interims retry.
type Job = () => Promise<unknown>;
const concurrency = 8;
const capacity = 64;
const pending = new Set<string>();
const waiting: Array<() => void> = [];
let active = 0;

export async function dispatchAfterAccounting(key: string, run: Job) {
  if (pending.has(key)) return;
  if (pending.size >= capacity) {
    console.warn('[ACCOUNTING] Disconnect queue full; next interim can retry');
    return;
  }
  pending.add(key);
  if (active < concurrency) active++;
  else await new Promise<void>(resolve => waiting.push(resolve));
  try {
    await run();
  } catch {
    // No raw packets, voucher codes or credentials in the log.
    console.warn('[ACCOUNTING] Disconnect pending; next interim can retry');
  } finally {
    pending.delete(key);
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}
