/**
 * Independent NAS / MikroTik vs FreeRADIUS Diagnostics Evaluator
 * Hadramout RADIUS — Section 11 (Strict Service Separation)
 *
 * Guarantees that MikroTik API connectivity is NEVER conflated with
 * RADIUS Authentication or RADIUS Accounting health.
 */

export type ServiceHealthState = 'connected' | 'degraded' | 'disconnected' | 'untested';

export interface ProbeOutcome {
  ok: boolean;
  latencyMs: number | null;
  checkedAt: string;
  error?: string | null;
}

export interface NasDiagnosticsSnapshot {
  routerId: string;
  routerName: string;
  authMode: 'radius' | 'local';
  api: {
    state: ServiceHealthState;
    latencyMs: number | null;
    lastSuccessAt: string | null;
    error: string | null;
  };
  radiusAuth: {
    state: ServiceHealthState;
    latencyMs: number | null;
    lastSuccessAt: string | null;
    error: string | null;
  };
  radiusAccounting: {
    state: ServiceHealthState;
    lastPacketAt: string | null;
    error: string | null;
  };
  overallSummaryAr: string;
}

export function evaluateNasDiagnostics(params: {
  routerId: string;
  routerName: string;
  authMode: string | null | undefined;
  apiProbe?: ProbeOutcome | null;
  radiusAuthProbe?: ProbeOutcome | null;
  lastAccountingPacketAt?: Date | null;
  now?: Date;
  accountingStaleMinutes?: number;
}): NasDiagnosticsSnapshot {
  const now = params.now || new Date();
  const staleMs = (params.accountingStaleMinutes ?? 30) * 60 * 1000;
  const authMode: 'radius' | 'local' =
    String(params.authMode || '').toLowerCase() === 'local' ? 'local' : 'radius';

  const apiState: ServiceHealthState = !params.apiProbe
    ? 'untested'
    : params.apiProbe.ok
      ? 'connected'
      : 'disconnected';

  const radiusAuthState: ServiceHealthState = !params.radiusAuthProbe
    ? 'untested'
    : params.radiusAuthProbe.ok
      ? 'connected'
      : 'disconnected';

  let radiusAcctState: ServiceHealthState = 'untested';
  let acctError: string | null = null;
  if (params.lastAccountingPacketAt) {
    const ageMs = now.getTime() - params.lastAccountingPacketAt.getTime();
    if (ageMs >= 0 && ageMs <= staleMs) {
      radiusAcctState = 'connected';
    } else {
      radiusAcctState = 'degraded';
      acctError = 'لم تصل حزم محاسبة RADIUS حديثة ضمن المهلة المتوقعة';
    }
  } else if (authMode === 'radius') {
    radiusAcctState = 'disconnected';
    acctError = 'لا توجد حزم محاسبة مسجلة من هذا الجهاز بعد';
  }

  let overallSummaryAr: string;
  if (authMode === 'radius') {
    if (radiusAuthState === 'connected' && apiState === 'connected') {
      overallSummaryAr = 'خدمة RADIUS وMikroTik API متصلتان وتعملان بشكل مستقل سليم.';
    } else if (apiState === 'connected' && radiusAuthState !== 'connected') {
      overallSummaryAr =
        'MikroTik API متصل، لكن خدمة مصادقة RADIUS غير مؤكدة أو غير متصلة — لا يُعد الجهاز متصلاً بـ RADIUS.';
    } else if (radiusAuthState === 'connected' && apiState !== 'connected') {
      overallSummaryAr = 'مصادقة RADIUS تعمل، لكن اتصال MikroTik API متعذر.';
    } else {
      overallSummaryAr = 'تعذر التحقق من اتصال MikroTik API وخدمة RADIUS.';
    }
  } else {
    overallSummaryAr =
      apiState === 'connected'
        ? 'الراوتر في الوضع المحلي (Local) واتصال MikroTik API سليم.'
        : 'الراوتر في الوضع المحلي (Local) لكن اتصال MikroTik API متعذر.';
  }

  return {
    routerId: params.routerId,
    routerName: params.routerName,
    authMode,
    api: {
      state: apiState,
      latencyMs: params.apiProbe?.latencyMs ?? null,
      lastSuccessAt: params.apiProbe?.ok ? params.apiProbe.checkedAt : null,
      error: params.apiProbe?.ok ? null : (params.apiProbe?.error ?? null),
    },
    radiusAuth: {
      state: radiusAuthState,
      latencyMs: params.radiusAuthProbe?.latencyMs ?? null,
      lastSuccessAt: params.radiusAuthProbe?.ok ? params.radiusAuthProbe.checkedAt : null,
      error: params.radiusAuthProbe?.ok ? null : (params.radiusAuthProbe?.error ?? null),
    },
    radiusAccounting: {
      state: radiusAcctState,
      lastPacketAt: params.lastAccountingPacketAt
        ? params.lastAccountingPacketAt.toISOString()
        : null,
      error: acctError,
    },
    overallSummaryAr,
  };
}
