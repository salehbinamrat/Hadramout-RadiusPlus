import type { runHotspotSync, runPppoeSessionSync } from '@/server/cron/additional-jobs';

export type SessionSyncResults = {
  pppoe?: Awaited<ReturnType<typeof runPppoeSessionSync>>;
  hotspot?: Awaited<ReturnType<typeof runHotspotSync>>;
};

/** The jobs can return errors without throwing. Expose counts, never driver errors. */
export function sessionSyncResponse({ pppoe, hotspot }: SessionSyncResults) {
  const errorCount = (pppoe?.errors.length ?? 0) + (hotspot?.errors.length ?? 0);
  const success = errorCount === 0;
  const partial = !success && Boolean(
    (pppoe && (pppoe.routersChecked > 0 || pppoe.closed > 0)) ||
    (hotspot && (!hotspot.errors.length || hotspot.activated || hotspot.expired || hotspot.mikrotikUpdated || hotspot.timeoutUpdated)),
  );
  const summary: string[] = [];
  if (pppoe) {
    const totalRouters = pppoe.routersChecked + pppoe.routersFailed;
    if (totalRouters) summary.push(`اكتمل فحص ${pppoe.routersChecked} من ${totalRouters} راوتر. أُغلق ${pppoe.closed} من سجلات الجلسات القديمة.`);
    else summary.push(pppoe.errors.length ? 'تعذّر بدء فحص الراوترات.' : 'لا توجد راوترات RADIUS نشطة.');
  }
  if (hotspot) summary.push(`فُعّل ${hotspot.activated} كرت. انتهت صلاحية ${hotspot.expired} كرت.`);
  if (errorCount) summary.push(`عدد الأخطاء ${errorCount}. تحقق من حالة الخدمات والاتصال بالراوترات.`);
  const message = summary.join(' ');
  return {
    status: success ? 200 : partial ? 207 : 502,
    body: {
      success, partial, errorCount, message,
      ...(!success && { error: message }),
      result: {
        ...(pppoe && { pppoe: { ...pppoe, errors: pppoe.errors.map(() => 'تعذرت مزامنة جلسات PPPoE.') } }),
        ...(hotspot && { hotspot: { ...hotspot, errors: hotspot.errors.map(() => 'تعذرت مزامنة بعض بيانات الكروت.') } }),
      },
    },
  };
}
