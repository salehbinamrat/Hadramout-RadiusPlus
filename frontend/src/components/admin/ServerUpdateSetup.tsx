'use client';

const repo = 'https://github.com/salehbinamrat/Hadramout-RadiusPlus';
const clone = 'git clone --branch main --single-branch --no-tags ' + repo + '.git';
const host = 'sudo bash /root/radiusplus-review/scripts/panel-setup.sh';
const full = /^[a-f0-9]{40}$/;

type Props = {
  base: string; latest: string; publisher: boolean; supervisor: boolean; source: boolean;
};

export function ServerUpdateSetup({base, latest, publisher, supervisor, source}: Props) {
  const installed = source && full.test(base) ? base : null;
  const instructions = [
    {
      title: 'فحص التثبيت على خادم Debian',
      note: 'استنسخ المشروع في مجلد مراجعة جديد مرة واحدة. طابق البصمة مع المستودع الرسمي من اتصال موثوق قبل تشغيل الأداة. لا تغيّر مجلد التطبيق العامل.',
      commands: ['sudo ' + clone + ' /root/radiusplus-review', 'sudo git -C /root/radiusplus-review rev-parse HEAD'],
    },
    {
      title: 'قراءة بصمة جهازك',
      note: 'يعرض الفحص BASE_SHA للنسخة المثبّتة ويكشف متطلبات الخادم الناقصة. عند فشل الاتصال راجع DNS والساعة وشهادات النظام ووصول حساب الخدمة إلى GitHub عبر المنفذ 443.',
      commands: [host + ' inspect'],
    },
    ...(!supervisor || !publisher ? [
      {
        title: 'إذن التثبيت من بيئة الناشر',
        note: installed
          ? 'طابق BASE_SHA أولًا. نفّذ الأمر بحساب عادي من إقلاع مستقل على الجهاز نفسه أو جهاز موثوق. لإنشاء أول مفتاح فقط أضف --first-key إلى آخر أمر. احفظ المفتاح الخاص المشفّر ونسخته الاحتياطية خارج الخادم.'
          : 'تعذّر إثبات بصمة التثبيت. صحّح المصدر وأعد الفحص قبل إصدار الإذن.',
        commands: installed ? [clone + ' "$HOME/radiusplus-publisher"', 'cd "$HOME/radiusplus-publisher"',
          'bash scripts/panel-setup.sh permit ' + installed] : [],
      },
      {
        title: 'تجهيز المشرف على الخادم',
        note: 'انقل مجلد الإذن فقط إلى /root/radiusplus-install-permit بملكية root وصلاحية 700. أدخل بصمة المفتاح العام ذات 64 خانة من شاشة الناشر عبر قناة مستقلة. الإذن صالح سبعة أيام. بعد نجاح التجهيز أعد الإقلاع في موعد صيانة ثم كرّر الفحص.',
        commands: installed ? ['read -r PUBLIC_SHA256', host + ' enroll /root/radiusplus-install-permit "$PUBLIC_SHA256"'] : [],
      },
    ] : []),
    {
      title: 'التحقق بعد الإقلاع واعتماد الإصدار',
      note: 'تحقّق من RECOVERY_BOOT=PASS. بعد اختبار الترقية والاستعادة يعتمد الناشر الإصدار الموقّع وينشر البيان مع وسم server-approved. راجع دليل الاعتماد ثم أعد التحقق من اللوحة. لن تبدأ الصيانة قبل تأكيد المدير العام.',
      commands: [host + ' inspect'],
    },
  ];
  function download() {
    const body = [
      'تجهيز تحديث حضرموت راديوس',
      'BASE_SHA=' + (installed ?? 'unknown'),
      'MAIN_SHA=' + (full.test(latest) ? latest : 'unknown'),
      ...instructions.map(step => [step.title, step.note, ...step.commands].join('\n')),
      repo + '/blob/main/docs/FIRST-PANEL-UPDATE-AR.md',
      repo + '/blob/main/docs/RADIUSPLUS-APPROVAL-AR.md',
    ].join('\n\n');
    const href = URL.createObjectURL(new Blob(['\uFEFF', body], {type:'text/plain;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = href;
    a.download = 'hadramout-update-steps.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  return <details className="min-w-0 rounded-xl border border-border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">خطوات تجهيز التحديث على جهازك</summary>
    <p className="mt-3">الأوامر للتنفيذ على الجهاز المحدد في كل خطوة. لا تُدخل أي مفتاح خاص في اللوحة.</p>
    <ol className="list-decimal space-y-3 ps-5 mt-3">
      {instructions.map(step => <li className="space-y-1" key={step.title}>
        <strong>{step.title}</strong>
        <p className="break-words text-muted-foreground">{step.note}</p>
        {step.commands.map(cmd => <code key={cmd} dir="ltr" translate="no"
          className="block select-all break-all rounded-lg bg-muted p-2 text-left">{cmd}</code>)}
      </li>)}
    </ol>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button type="button" className="min-h-[44px] rounded-lg border border-border px-3 py-2 font-medium" onClick={download}>تنزيل خطوات التجهيز</button>
      <a className="underline" href={repo+'/blob/main/docs/FIRST-PANEL-UPDATE-AR.md'} target="_blank" rel="noopener noreferrer">خطوات أول تحديث</a>
      <a className="underline" href={repo+'/blob/main/docs/RADIUSPLUS-APPROVAL-AR.md'} target="_blank" rel="noopener noreferrer">توقيع الإصدار ونشره</a>
    </div>
  </details>;
}
