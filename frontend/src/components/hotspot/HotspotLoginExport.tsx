'use client';

import { useState } from 'react';
import { createHotspotLoginHtml, type HotspotLoginMode } from '@/lib/hotspot-login-template';

export default function HotspotLoginExport() {
  const [mode, setMode] = useState<HotspotLoginMode>('username-only');
  const [allowChoice, setAllowChoice] = useState(true);
  const download = () => {
    const blob = new Blob([createHotspotLoginHtml(mode, allowChoice)], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'login.html';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section dir="rtl" className="ao-card p-4 space-y-4" aria-labelledby="hotspot-login-export">
      <h2 id="hotspot-login-export" className="text-lg font-bold text-foreground">صفحة دخول الهوتسبوت (MikroTik)</h2>
      <p className="text-sm text-muted-foreground">إنشاء ملف دخول مستقل لكل شبكة. لا يغيّر إعدادات الراوتر أو الكروت تلقائيًا.</p>
      <label className="block text-sm font-semibold">نمط الدخول الافتراضي
        <select value={mode} onChange={e => setMode(e.target.value as HotspotLoginMode)} className="mt-2 block w-full rounded-xl border border-border bg-input p-3">
          <option value="username-only">اسم مستخدم فقط</option>
          <option value="same">اسم مستخدم وكلمة مرور متشابهان</option>
          <option value="different">اسم مستخدم وكلمة مرور مختلفان</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowChoice} onChange={e => setAllowChoice(e.target.checked)} /> إتاحة الأنماط الثلاثة للمشترك</label>
      <p className="text-xs text-muted-foreground">النمط الأول يستخدم الرمز نفسه للمصادقة دون إظهار حقل كلمة المرور، وفق كروت النوع المتشابه الموجودة. النمط المختلف يتطلب بيانات منفصلة. يدعم التصميم الوضع النهاري والليلي.</p>
      <button type="button" onClick={download} className="ao-gradient-primary rounded-xl px-4 py-3 font-semibold text-white">تنزيل login.html</button>
      <p className="text-xs text-muted-foreground">احتفظ بنسخة من مجلد الهوتسبوت الأصلي. استبدل login.html داخل نسخة اختبار من المجلد مع الإبقاء على md5.js وبقية صفحات الحالة والخروج. يلزم HTTPS أو HTTP-CHAP. اختبر قبل الاعتماد.</p>
    </section>
  );
}
