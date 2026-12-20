"use client";
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiAdmin } from '@/lib/api';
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
export default function MobileAppsPage() {
  const [origin, setOrigin] = useState('');
  const [pairing, setPairing] = useState<{ payload: string; qr: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { setOrigin(window.location.origin); }, []);
  async function generate() {
    setBusy(true); setPairing(null); setMessage('');
    try { setPairing(await apiAdmin<{ payload: string; qr: string }>('/api/admin/mobile-connection', { method: 'POST', body: JSON.stringify({ origin }) })); }
    catch { setMessage('تعذر إنشاء الرمز. تحقق من صلاحياتك وعنوان HTTPS.'); }
    finally { setBusy(false); }
  }
  async function copy() {
    if (!pairing) return;
    try { await navigator.clipboard.writeText(pairing.payload); setMessage('تم نسخ بيانات الربط.'); }
    catch { setMessage('تعذر النسخ التلقائي؛ انسخ النص الظاهر يدويًا.'); }
  }
  return <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-4">
    <header><h1 className="text-2xl font-bold text-foreground">تطبيقات الهاتف والربط بالخادم</h1><p className="mt-2 text-muted-foreground">دليل تثبيت وربط تطبيقات حضرموت راديوس</p></header>
    <Card className="py-5"><CardHeader><CardTitle>بيانات الاتصال</CardTitle></CardHeader><CardContent className="space-y-4">
      <p>اتصل بالشبكة المحلية أو VPN، أو استخدم النطاق الخارجي المصرح به. أدخل عنوان HTTPS بشهادة موثوقة من الهاتف، دون مسار API. العنوان الحالي اقتراح من المتصفح وليس إثباتًا لإمكانية وصول الهاتف.</p>
      <label htmlFor="mobile-origin">عنوان الخادم</label><Input id="mobile-origin" dir="ltr" type="url" value={origin} disabled={busy} onChange={e=>{setOrigin(e.target.value);setPairing(null);setMessage('');}} />
      <Button onClick={generate} disabled={busy || !origin}>{busy?'جارٍ الإنشاء…':'إنشاء رمز الربط'}</Button>
      {pairing && <div className="space-y-3"><img src={pairing.qr} alt="رمز QR لعنوان الخادم دون بيانات اعتماد" width={280} height={280} className="max-w-full rounded-lg border bg-white"/><textarea dir="ltr" readOnly value={pairing.payload} aria-label="بيانات الربط" className="w-full rounded-lg border border-border p-2"/><Button variant="outline" onClick={copy}>نسخ بيانات الربط</Button></div>}
      <p aria-live="polite">{message}</p><p>افتح إعدادات الخادم في التطبيق، الصق العنوان أو نص رمز QR المقروء، ثم اختبر الاتصال وراجع اسم الخادم قبل الحفظ. لا يتضمن الرمز كلمات مرور.</p>
    </CardContent></Card>
    <section className="grid gap-3 sm:grid-cols-2">{roles.map(([name,login])=><Card key={name} className="py-4"><CardHeader><CardTitle>حضرموت راديوس — {name}</CardTitle></CardHeader><CardContent><p>{login}</p><p className="mt-2 text-muted-foreground">حالة APK والإصدار والتنزيل: راجع صفحة إدارة التطبيقات؛ لا يعني وجود التطبيق أن بناءه معتمد.</p><Link className="mt-3 inline-block font-semibold text-primary underline" href="/admin/download-apk">إدارة حزم التطبيقات</Link></CardContent></Card>)}</section>
    <Card className="py-4"><CardHeader><CardTitle>حل مشكلات الاتصال</CardTitle></CardHeader><CardContent className="space-y-2"><p>إذا فشل الاختبار، تحقق من الاتصال بالشبكة أو VPN والعنوان والشهادة وتوافق API. إذا لم تتوفر خدمة OTP فاطلب من المسؤول تهيئتها؛ لا يمكن الدخول بالرقم وحده.</p><p>لا تثبت APK من مصدر غير موثوق، ولا تشارك رمز التحقق أو كلمة المرور. عند تغيير الخادم، يجب تسجيل الدخول مرة أخرى.</p></CardContent></Card>
  </main>;
}
