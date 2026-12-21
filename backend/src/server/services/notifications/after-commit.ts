/**
 * A committed receipt must reach the caller even when one provider hangs.
 * Never retry an ambiguous delivery. The late promise remains observed and
 * each transport enforces its own network timeout.
 */
export async function notifyAfterCommit(jobs: Array<() => Promise<unknown>>, waitMs = 2500) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deliveries = Promise.allSettled(jobs.map(job => Promise.resolve().then(job)));
    const settled = await Promise.race([
      deliveries,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), waitMs); }),
    ]);
    if (settled === null) return 'pending';
    return settled.some(result => result.status === 'rejected') ? 'incomplete' : 'settled';
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
