/**
 * Only call after resolving a verified customer session. The bundled GenieACS
 * adapter has no device binding or restart operation. A site assignment alone
 * cannot enable either operation, and checking availability must not poll an ONT.
 */
export function customerCapabilities(site: { routerId: string | null }) {
  const reason = site.routerId
    ? 'خدمة إدارة المودم غير مفعّلة في هذه الشبكة. تواصل مع الدعم لتعديل إعدادات الشبكة اللاسلكية.'
    : 'لم يُربط اشتراكك براوتر في هذه الشبكة. تواصل مع الدعم لمراجعة الربط.';
  return {
    wifi: { available: false, reason },
    modemRestart: { available: false, reason: 'إعادة تشغيل المودم عن بُعد غير مدعومة في هذا الإصدار.' },
  };
}
