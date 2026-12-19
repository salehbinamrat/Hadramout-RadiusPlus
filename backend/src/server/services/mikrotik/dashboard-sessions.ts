/** Each dashboard request consumes only its authorized routers. Share work
 * while a device poll is in flight, never a combined response across scopes. */
export function dashboardReader<T>(read: (routerId: string, kind: 'pppoe' | 'hotspot') => Promise<T[]>) {
  const inFlight = new Map<string, Promise<T[]>>();
  function readOnce(id: string, kind: 'pppoe' | 'hotspot') {
    const key = kind + ':' + id;
    let task = inFlight.get(key);
    if (!task) {
      task = read(id, kind).finally(() => inFlight.delete(key));
      inFlight.set(key, task);
    }
    return task;
  }

  return async (routers: { id: string }[], budgetMs = 12_000) => {
    const sessions: T[] = [];
    const ids = [...new Set(routers.map(router => router.id))];
    let next = 0;
    let complete = 0;
    let stopped = false;
    async function worker() {
      while (!stopped && next < ids.length) {
        const id = ids[next++];
        let ok = true;
        await Promise.all((['pppoe', 'hotspot'] as const).map(async kind => {
          try {
            const rows = await readOnce(id, kind);
            if (!stopped) for (const row of rows) sessions.push(row);
          } catch {
            ok = false;
          }
        }));
        if (ok && !stopped) complete++;
      }
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all(Array.from({ length: Math.min(ids.length, 6) }, worker)),
        new Promise<void>(resolve => { timer = setTimeout(resolve, budgetMs); }),
      ]);
    } finally {
      stopped = true;
      clearTimeout(timer);
    }
    return { sessions, incomplete: ids.length - complete };
  };
}
