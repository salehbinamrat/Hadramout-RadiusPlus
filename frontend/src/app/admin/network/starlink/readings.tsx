type Diagnostics = {hardwareVersion:string|null;softwareVersion:string|null;disablementCode:string|null;activeAlerts:string[]|null};
export type Action = 'diagnostics'|'reachability';
export type Probe = { id:string; updatedAt:string;latencyMs?:number|null;success:boolean; state:'unconfigured'|'port-reachable'|'port-unreachable'|'identity-unconfigured'|'identity-mismatch'|'diagnostics-unavailable'|'diagnostics-failed'|'diagnostics-verified'; checkedAt:string; diagnostics?:Diagnostics };
export const labels:Record<Probe['state'],string>={unconfigured:'لم يُهيّأ مسار الوصول', 'port-reachable':'منفذ الإدارة قابل للوصول', 'port-unreachable':'تعذر الوصول إلى منفذ الإدارة', 'identity-unconfigured':'لم يضبط معرّف الصحن المتوقع', 'identity-mismatch':'معرّف الصحن لا يطابق الإعداد — لم تُعتمد القراءة', 'diagnostics-unavailable':'أداة التشخيص غير مجهزة على الخادم', 'diagnostics-failed':'تعذرت قراءة تشخيص الصحن', 'diagnostics-verified':'تمت قراءة التشخيص ومطابقة معرّف الصحن'};

const alertLabels:Record<string,string>={dishIsHeating:'تسخين الصحن',dishThermalThrottle:'تقييد بسبب الحرارة',dishThermalShutdown:'إيقاف حراري',powerSupplyThermalThrottle:'ارتفاع حرارة مزود الطاقة',motorsStuck:'تعثر المحركات',mastNotNearVertical:'اتجاه الحامل غير مناسب',slowEthernetSpeeds:'سرعة ارتباط Ethernet منخفضة',softwareInstallPending:'تحديث برمجي ينتظر إعادة التشغيل',movingTooFastForPolicy:'تجاوز سرعة الحركة المسموح بها',obstructed:'عوائق أمام الصحن'};
const restrictions = new Map([
  ['UNKNOWN','حالة القيود غير معروفة'],['OKAY','لا قيود مُبلغ عنها'],
  ['NO_ACTIVE_ACCOUNT','لا يوجد اشتراك نشط'],['TOO_FAR_FROM_SERVICE_ADDRESS','الصحن بعيد عن عنوان الخدمة'],
  ['IN_OCEAN','الخطة لا تسمح بالاستخدام في البحر'],['BLOCKED_COUNTRY','الخدمة محظورة في هذه الدولة'],
  ['DATA_OVERAGE_SANDBOX_POLICY','تقييد بعد تجاوز حصة البيانات'],['CELL_IS_DISABLED','خلية التغطية معطلة'],
  ['ROAM_RESTRICTED','التجوال مقيّد'],['UNKNOWN_LOCATION','تعذّر تحديد الموقع للتحقق من التغطية'],
  ['ACCOUNT_DISABLED','الحساب معطل، راجع الحساب الرسمي'],['UNSUPPORTED_VERSION','برنامج الصحن يحتاج إلى تحديث'],
  ['MOVING_TOO_FAST_FOR_POLICY','تجاوز سرعة الحركة المسموح بها'],
]);
const dateFormat = new Intl.DateTimeFormat('ar-YE-u-nu-latn',{timeZone:'Asia/Aden',dateStyle:'short',timeStyle:'medium'});

export type HistoricalReading = {
  checkedAt: string;
  diagnostics: Diagnostics;
  recoveredAlerts: string[] | null;
};

function timestamp(value: string) {
  return Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : 'وقت القراءة غير متاح';
}

function alertList(keys: string[] | null) {
  if (!Array.isArray(keys)) return 'غير متاحة';
  if (!keys.length) return 'لم تُبلغ الواجهة عن تنبيه معروف';
  return keys.map(key => Object.hasOwn(alertLabels, key) ? alertLabels[key] : 'تنبيه غير معروف').join('، ');
}

export function Reading({ result }: { result: Probe }) {
  const diagnostics = result.state === 'diagnostics-verified' && result.diagnostics;
  const port = result.state === 'port-reachable';
  const tone = diagnostics || port ? 'border-primary/40' : 'border-amber-600/50';
  return <div className={`border-s-2 ps-3 space-y-1 text-sm ${tone}`}>
    <p className="font-semibold">{labels[result.state]}</p>
    {port && typeof result.latencyMs === 'number' && Number.isFinite(result.latencyMs) && result.latencyMs >= 0 &&
      <p>زمن فتح المنفذ {result.latencyMs} ملّي ثانية</p>}
    <p className="text-xs text-muted-foreground">آخر فحص يدوي <time dateTime={result.checkedAt}>{timestamp(result.checkedAt)}</time></p>
    {diagnostics && <>
      <p>إصدار العتاد <bdi className="break-all">{diagnostics.hardwareVersion || 'غير متاح'}</bdi></p>
      <p>إصدار البرنامج <bdi className="break-all">{diagnostics.softwareVersion || 'غير متاح'}</bdi></p>
      <p>قيود الخدمة · {diagnostics.disablementCode
        ? restrictions.get(diagnostics.disablementCode) ?? 'رمز غير معروف' : 'غير متاح'}</p>
      <p>التنبيهات · {alertList(diagnostics.activeAlerts)}</p>
    </>}
  </div>;
}

export function AlertHistory({ rows }: { rows?: HistoricalReading[] }) {
  if (!Array.isArray(rows)) return <p className="text-xs text-muted-foreground">سجل القراءات غير متاح.</p>;
  if (!rows.length) return <p className="text-xs text-muted-foreground">لا توجد قراءات موثّقة لهذا الربط.</p>;
  return <details className="border-t border-border pt-3 text-sm">
    <summary className="cursor-pointer font-semibold">
      سجل التنبيهات والتعافي ({rows.length})
      <span className="mt-1 block text-xs font-normal text-muted-foreground">
        آخر قراءة موثّقة <time dateTime={rows[0].checkedAt}>{timestamp(rows[0].checkedAt)}</time>
      </span>
    </summary>
    <p className="mt-2 text-xs text-muted-foreground">آخر خمس قراءات موثّقة للربط الحالي بتوقيت عدن.</p>
    <ol className="divide-y divide-border">
      {rows.slice(0, 5).map((row, index) => <li key={row.checkedAt + index} className="py-2 space-y-1">
        <time className="text-xs text-muted-foreground" dateTime={row.checkedAt}>{timestamp(row.checkedAt)}</time>
        <p className={row.diagnostics?.activeAlerts?.length ? 'text-amber-800 dark:text-amber-200' : ''}>
          التنبيهات · {alertList(row.diagnostics?.activeAlerts)}
        </p>
        {Array.isArray(row.recoveredAlerts)
          ? row.recoveredAlerts.length > 0 && <p className="text-emerald-800 dark:text-emerald-300">
            زالت التنبيهات · {alertList(row.recoveredAlerts)}
          </p>
          : <p className="text-xs text-muted-foreground">لا توجد مقارنة كافية لتأكيد التعافي.</p>}
      </li>)}
    </ol>
  </details>;
}
