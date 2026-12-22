"use client";
import { useEffect, useState } from 'react';
import { copyLink, localAddress, PORTALS, type PortalKey } from '@/lib/mobile-portal';
import Link from 'next/link';
import { apiAdmin, ApiError } from '@/lib/api';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
const roles = [
  ['الإدارة', 'اسم المستخدم وكلمة المرور لحساب الإدارة المخول، والتحقق الثنائي عند تفعيله.'],
  ['المشترك', 'اسم مستخدم المشترك وكلمة مروره عند تعطيل OTP، أو رقم الهاتف/معرف المشترك ثم رمز التحقق. ربط كروت Hotspot مستقل وغير متاح حاليًا.'],
  ['الوكيل', 'سجّل رقم الهاتف من الموزعون ← قائمة الموزعين ← إضافة موزع أو تعديل الموزع. عيّن كلمة مرور وخيار التحقق. يدخل الموزع بالرقم الدولي وكلمة المرور، ثم رمز واتساب إذا اشترطته الإدارة.'],
  ['المحصل', 'اسم المستخدم وكلمة المرور لحساب المحصل.'],
  ['الفني', 'اسم المستخدم وكلمة المرور لحساب الفني.'],
] as const;
const routes = [
  ['lan', 'الشبكة المحلية', 'اتصل بشبكة الخادم وأدخل عنوانه الداخلي الثابت. إذا كانت الشهادة محلية فاختر ربط حضرموت أدناه.'],
  ['vpn', 'شبكة خاصة VPN', 'شغّل اتصال VPN على الهاتف أولًا. استخدم العنوان الذي تصل إليه عبر الشبكة الخاصة ويطابق الشهادة.'],
  ['direct', 'HTTPS مباشر', 'أدخل عنوان الخدمة بشهادة يثق بها الهاتف. يمكنك تحديد منفذ HTTPS إذا كانت الخدمة تستمع عليه.'],
  ['cloudflare', 'نفق Cloudflare', 'أدخل اسم النطاق المنشور للنفق. يجب أن تصل طلبات التطبيق إلى واجهة النظام دون صفحة تحقق تفاعلية وسيطة.'],
] as const;
type Route = typeof routes[number][0];

function tunnelName(value: string) {
  try {
    const url = new URL(value.includes('://') ? value : 'https://' + value);
    return url.protocol === 'https:' && !url.port && url.hostname.includes('.') && /[a-z]/i.test(url.hostname) && !url.hostname.includes(':');
  } catch { return false; }
}

export default function MobileAppsPage() {
  const [origin, setOrigin] = useState('');
  const [pairing, setPairing] = useState<{ payload: string; qr: string } | null>(null);
  const [role, setRole] = useState<PortalKey | ''>('');
  const [local, setLocal] = useState(false);
  const [route, setRoute] = useState<Route>('direct');
  const lan = (route === 'lan' || route === 'vpn') && localAddress(origin.trim());
  const needsDomain = route === 'cloudflare' && !!origin.trim() && !tunnelName(origin.trim());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const suggested = window.location.protocol === 'http:' ? 'https://' + window.location.hostname : window.location.origin;
    setOrigin(suggested);
    setLocal(localAddress(suggested));
    setRoute(localAddress(suggested) ? 'lan' : 'direct');
  }, []);
  function changeRoute(next: Route) {
    setRoute(next);
    setLocal(next === 'lan' && localAddress(origin.trim()));
    setPairing(null);
    setMessage('');
    if (next === 'cloudflare' && !tunnelName(origin.trim())) setOrigin('');
  }
  async function generate() {
    if (needsDomain) return;
    setBusy(true); setPairing(null); setMessage('');
    try { setPairing(await apiAdmin<{ payload: string; qr: string }>('/api/admin/mobile-connection', { method: 'POST', body: JSON.stringify({ origin, role: role || undefined, local: lan && local }) })); }
    catch (error) { setMessage(error instanceof ApiError && [400, 409].includes(error.status) ? error.message : 'تعذر إنشاء الرمز. تحقق من صلاحياتك وعنوان HTTPS.'); }
    finally { setBusy(false); }
  }
  async function copy() {
    if (!pairing) return;
    setMessage(await copyLink(pairing.payload) ? 'تم نسخ بيانات الربط.' : 'تعذر النسخ التلقائي. انسخ النص الظاهر يدويًا.');
  }
  return <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-4">
    <header><h1 className="text-2xl font-bold text-foreground">تطبيقات الهاتف والربط بالخادم</h1><p className="mt-2 text-muted-foreground">دليل تثبيت وربط تطبيقات حضرموت راديوس</p></header>
    <Card className="py-5"><CardHeader><CardTitle>بيانات الاتصال</CardTitle></CardHeader><CardContent className="space-y-4">
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="text-sm font-semibold">طريقة وصول الهاتف إلى الخادم</legend>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {routes.map(([id, label]) => <label key={id} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-3 text-sm text-foreground ${route === id ? 'border-primary bg-muted font-semibold' : 'border-border'}`}>
            <input type="radio" name="mobile-route" checked={route === id} onChange={() => changeRoute(id)} className="shrink-0 accent-brand-500"/>{label}
          </label>)}
        </div>
        <p className="text-sm" aria-live="polite">{routes.find(([id]) => id === route)?.[2]}</p>
        {route === 'cloudflare' && <Link href="/admin/settings/cloudflare-tunnel" className="inline-block text-sm underline">فحص حالة النفق وإعداده</Link>}
      </fieldset>
      <p className="text-sm text-muted-foreground">أدخل عنوان النظام المشفّر أو الصق رابط بوابة التطبيق. يستخدم التطبيق HTTPS حتى عند نسخ رابط ويب محلي. اختبر الوصول من الهاتف قبل الحفظ. لا يُنشئ اختيار طريقة الربط نفقًا أو يغيّر إعدادات الشبكة.</p>
      <label className="block">التطبيق
        <select className="mt-1 block min-h-11 w-full rounded-md border border-border bg-card px-3 text-foreground" disabled={busy} value={role}
          onChange={e => {setRole(e.target.value as PortalKey | '');setPairing(null);setMessage('');}}>
          <option value="">تلقائي حسب الرابط أو لكل التطبيقات عند إدخال عنوان الخادم</option>
          {Object.entries(PORTALS).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
        </select>
      </label>
      <label htmlFor="mobile-origin">عنوان الخادم</label><Input id="mobile-origin" dir="ltr" type="url" value={origin} disabled={busy} onChange={e=>{setOrigin(e.target.value);setLocal(route === 'lan' && localAddress(e.target.value.trim()));setPairing(null);setMessage('');}} />
      {needsDomain && <p role="alert" className="text-sm text-destructive">أدخل اسم النطاق المربوط بالنفق بشهادة HTTPS موثوقة.</p>}
      {lan && <div className="space-y-2 rounded-xl border border-border bg-muted p-4 text-sm">
        <label className="flex items-center gap-2 font-bold"><input type="checkbox" checked={local} disabled={busy} onChange={e=>{setLocal(e.target.checked);setPairing(null);setMessage('');}}/>ربط محلي بشهادة حضرموت</label>
        {local ? <>
          <p>جهّز الشهادة من جهاز الخادم مرة واحدة. امسح الرمز بالتطبيق المحدّث وأدخل بصمة الربط من شاشة الخادم عبر قناة موثوقة. أعد المسح بعد تجديد الشهادة.</p>
          <a className="underline" href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/main/docs/FIRST-PANEL-UPDATE-AR.md#mobile" target="_blank" rel="noopener noreferrer">دليل الشهادة والبصمة والاستعادة</a>
        </> : <p>يشترط الربط العادي شهادة يثق بها الهاتف وتتضمن عنوان الشبكة. تغيير بادئة العنوان إلى HTTPS وحده لا يجهز الشهادة.</p>}
      </div>}
      <Button onClick={generate} disabled={busy || !origin.trim() || needsDomain}>{busy?'جارٍ الإنشاء…':'إنشاء رمز الربط'}</Button>
      {pairing && <div className="space-y-3"><img src={pairing.qr} alt="رمز QR لعنوان الخادم دون بيانات اعتماد" width={lan && local ? 440 : 300} height={lan && local ? 440 : 300} className="h-auto max-w-full rounded-lg border bg-white"/><textarea dir="ltr" readOnly value={pairing.payload} aria-label="بيانات الربط" className="w-full rounded-lg border border-border p-2"/><div className="flex flex-wrap items-center gap-4">
        <Button variant="outline" onClick={copy}>نسخ بيانات الربط</Button>
        <a href={pairing.qr} download="hadramout-pairing.png" className="text-sm font-semibold underline">تنزيل صورة الرمز</a>
      </div></div>}
      <p aria-live="polite">{message}</p><p>افتح إعدادات الخادم في التطبيق. {lan && local ? 'امسح الرمز أو الصق بياناته كاملة، ثم أدخل البصمة من جهاز الخادم.' : 'أدخل العنوان يدويًا أو امسح الرمز أو الصق بياناته.'} اختبر الاتصال وراجع الاسم والعنوان قبل الحفظ. شارك الرمز مع مستخدم مخوّل فقط.</p>
    </CardContent></Card>
    <section className="grid gap-3 sm:grid-cols-2">{roles.map(([name,login])=><Card key={name} className="py-4"><CardHeader><CardTitle>حضرموت راديوس — {name}</CardTitle></CardHeader><CardContent><p>{login}</p><p className="mt-2 text-muted-foreground">حالة APK والإصدار والتنزيل: راجع صفحة إدارة التطبيقات؛ لا يعني وجود التطبيق أن بناءه معتمد.</p><Link className="mt-3 inline-block font-semibold text-primary underline" href="/admin/download-apk">إدارة حزم التطبيقات</Link></CardContent></Card>)}</section>
    <Card className="py-4"><CardHeader><CardTitle>حل مشكلات الاتصال</CardTitle></CardHeader><CardContent className="space-y-2"><p>إذا فشل الاختبار، تحقق من الاتصال بالشبكة أو VPN والعنوان والشهادة وتوافق API. إذا لم تتوفر خدمة OTP فاطلب من المسؤول تهيئتها؛ لا يمكن الدخول بالرقم وحده.</p><p>لا تثبت APK من مصدر غير موثوق، ولا تشارك رمز التحقق أو كلمة المرور. عند تغيير الخادم، يجب تسجيل الدخول مرة أخرى.</p></CardContent></Card>
  </main>;
}
