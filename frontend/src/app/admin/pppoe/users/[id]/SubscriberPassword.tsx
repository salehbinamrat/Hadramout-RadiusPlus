'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Copy, Eye, EyeOff, Shield } from 'lucide-react';
import { apiAdmin } from '@/lib/api';

type Phase = 'idle' | 'loading' | 'visible' | 'copied' | 'failed' | 'copyFailed' | 'timeout';

export function SubscriberPassword({ id }: { id: string }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const output = useRef<HTMLElement>(null);
  const request = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);

  // Keep plaintext out of React state, query caches and hidden DOM nodes.
  const clear = useCallback(() => {
    request.current?.abort();
    request.current = null;
    window.clearTimeout(timer.current);
    if (output.current) output.current.textContent = '';
    setPhase('idle');
  }, []);

  useLayoutEffect(() => {
    window.addEventListener('blur', clear);
    window.addEventListener('pagehide', clear);
    window.addEventListener('beforeprint', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.removeEventListener('blur', clear);
      window.removeEventListener('pagehide', clear);
      window.removeEventListener('beforeprint', clear);
      document.removeEventListener('visibilitychange', clear);
      clear();
    };
  }, [clear, id]);

  const load = async (action: 'show' | 'copy') => {
    if (request.current || document.hidden) return;
    clear();
    const controller = new AbortController();
    request.current = controller;
    setPhase('loading');
    timer.current = window.setTimeout(() => {
      clear();
      setPhase('timeout');
    }, 15000);
    try {
      // Copy always rechecks server access, even during an active reveal.
      const data = await apiAdmin<{ password: string }>(
        `/api/pppoe/users/${encodeURIComponent(id)}/password`,
        { signal: controller.signal, cache: 'no-store' },
      );
      if (controller.signal.aborted) return;
      if (document.hidden || !output.current) return clear();
      if (typeof data?.password !== 'string' || !data.password) throw new Error();
      if (action === 'copy') {
        try {
          await navigator.clipboard.writeText(data.password);
        } catch {
          if (!controller.signal.aborted) setPhase('copyFailed');
          return;
        }
        if (controller.signal.aborted) return;
        setPhase('copied');
      } else {
        output.current.textContent = data.password;
        setPhase('visible');
      }
    } catch {
      if (!controller.signal.aborted) setPhase('failed');
    } finally {
      if (request.current === controller) {
        request.current = null;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(clear, 15000);
      }
    }
  };

  const visible = phase === 'visible';
  const busy = phase === 'loading';
  return (
    <div className="flex items-start gap-2 min-w-0 print:hidden">
      <Shield aria-hidden className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
      <div className="min-w-0">
        <div className="text-[11px] text-muted-foreground">كلمة مرور PPPoE</div>
        <bdi ref={output} dir="ltr" className="font-mono text-sm break-all whitespace-pre-wrap" />
        <div className="flex flex-wrap gap-3 text-xs text-primary">
          <button type="button" disabled={busy} className="inline-flex items-center gap-1 py-1"
            onClick={() => visible ? clear() : void load('show')}>
            {visible ? <EyeOff aria-hidden size={14} /> : <Eye aria-hidden size={14} />}
            {visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
          </button>
          <button type="button" disabled={busy} className="inline-flex items-center gap-1 py-1"
            onClick={() => void load('copy')}>
            <Copy aria-hidden size={14} />نسخ كلمة المرور
          </button>
        </div>
        <p role="status" className="text-[11px] text-muted-foreground">
          {busy && 'جارٍ التحقق من الصلاحية…'}
          {visible && 'ستُخفى تلقائيًا بعد ١٥ ثانية.'}
          {phase === 'copied' && 'نُسخت كلمة المرور إلى الحافظة.'}
          {phase === 'failed' && 'تعذّر جلب كلمة المرور. تحقّق من الصلاحية والاتصال.'}
          {phase === 'copyFailed' && 'تعذّر النسخ إلى الحافظة. تحقّق من إذن المتصفح.'}
          {phase === 'timeout' && 'انتهت مهلة الطلب. حاول مجددًا.'}
        </p>
      </div>
    </div>
  );
}
