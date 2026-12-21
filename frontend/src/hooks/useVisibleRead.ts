'use client';

import { useEffect, useState } from 'react';

type Read<T> = (signal: AbortSignal) => Promise<T>;
type Result<T> = { read: Read<T>; data: T; error?: never } | { read: Read<T>; data?: never; error: Error };

// The memoized reader identifies the account, filter and cursor. Never show a
// previous reader's data, even before React runs the old effect's cleanup.
export function useVisibleRead<T>(read: Read<T>, intervalMs: number, delayMs = 0) {
  const [result, setResult] = useState<Result<T>>();
  useEffect(() => {
    let polling: ReturnType<typeof setTimeout>;
    let deadline: ReturnType<typeof setTimeout>;
    let current: AbortController | null = null;
    function cancel() {
      clearTimeout(polling);
      clearTimeout(deadline);
      current?.abort();
      current = null;
    }
    async function run() {
      if (document.hidden || current) return;
      const controller = new AbortController();
      current = controller;
      deadline = setTimeout(() => controller.abort(), 15000);
      try {
        const data = await read(controller.signal);
        if (controller === current && !controller.signal.aborted) setResult({ read, data });
      } catch (error) {
        if (controller === current) setResult({ read, error: error instanceof Error ? error : new Error() });
      } finally {
        if (controller === current) {
          clearTimeout(deadline);
          current = null;
          polling = setTimeout(run, intervalMs);
        }
      }
    }
    function onVisibility() {
      cancel();
      if (!document.hidden) void run();
    }
    polling = setTimeout(run, delayMs);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancel();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [read, intervalMs, delayMs]);
  return result?.read === read ? result : undefined;
}
