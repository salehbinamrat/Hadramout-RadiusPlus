type SyncGroup = {
  observations: {
    status: 'ready' | 'failed'; type: 'pppoe' | 'hotspot'; routerId: string; name: string;
    readAt: string | null; lastReadAt: string | null; active: number | null; needsReview: boolean;
  }[];
  closed: number; historyUnavailable: boolean; warning: boolean;
};

// Only public per-source observations are returned. Never include job errors.
export function sessionSyncResponse(groups: SyncGroup[], areaLimited: boolean) {
  const observations = groups.flatMap(g => g.observations);
  const ready = observations.filter(row => row.status === 'ready').length;
  const failed = observations.length - ready;
  const historyUnavailable = groups.some(g => g.historyUnavailable);
  const warning = groups.some(g => g.warning);
  const state = !observations.length ? 'empty' : !ready ? 'failed' :
    failed || warning || historyUnavailable ? 'partial' : 'complete';
  const message = state === 'empty' ? 'لا يوجد راوتر نشط في النطاق المحدد.' :
    state === 'failed' ? 'تعذّرت قراءة جميع المصادر. عدد الجلسات غير معلوم.' :
      state === 'partial' ? 'اكتمل جزء من المزامنة. راجع تفاصيل المصادر.' : 'تمت قراءة جميع المصادر.';
  const summary = {
    state, ready, failed, total: observations.length,
    closed: groups.reduce((n, g) => n + g.closed, 0),
    historyUnavailable, warning, areaLimited, observations,
  };
  const status = { empty: 404, failed: 503, partial: 207, complete: 200 };
  return {
    status: status[state],
    body: {
      success: state === 'complete', partial: state === 'partial', message, summary,
      errorCount: failed + Number(warning) + Number(historyUnavailable),
      ...(!ready ? { error: message } : {}),
    },
  };
}
