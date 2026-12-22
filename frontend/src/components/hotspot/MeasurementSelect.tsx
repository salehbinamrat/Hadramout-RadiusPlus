'use client';

import { useId, useRef, useState } from 'react';

interface Props {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (n: number) => void;
  whole?: boolean;
}

function parseDraft(text: string) {
  const ascii = text.trim().replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) % 16)).replace(/[٫,]/, '.');
  return /^\d{1,3}(\.\d{1,2})?$/.test(ascii) ? Number(ascii) : NaN;
}

// Only commit a complete value. Intermediate keystrokes must never resize or move card elements.
export function MeasurementSelect({label, min, max, value, onChange, whole}: Props) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [draft,setDraft] = useState('');
  const parsed = parseDraft(draft);
  const valid = parsed >= min && parsed <= max;
  const presets = Array.from({length:Math.min(Math.floor(max),whole?max:40)-min+1},(_,i)=>min+i);
  const choices = Array.from(new Set([...presets,45,48,50,54,55,58,60,65,70,72,75,80,85,86,90,95,100,105,120,148,210,297,max,value]))
    .filter(n=>(n>=min && n<=max)||n===value).sort((a,b)=>a-b);
  function commit() {
    if(!valid)return;
    onChange(parsed);
    dialog.current?.close();
  }
  const control = 'w-full min-w-0 min-h-11 rounded-lg border border-border bg-background px-2 py-2 text-base text-foreground sm:text-sm';
  return <div className="min-w-0 space-y-1 text-sm" dir="rtl">
    <label htmlFor={id}>{label}</label>
    <select id={id} dir="ltr" className={control} value={value} onChange={event=>{
      if(event.target.value!=='custom') {onChange(Number(event.target.value));return;}
      setDraft(String(value));
      dialog.current?.showModal();
      requestAnimationFrame(()=>{field.current?.focus();field.current?.select();});
    }}>
      {!whole&&<option dir="rtl" value="custom">قيمة مخصّصة…</option>}
      {choices.map(n=><option key={n} value={n}>{n}</option>)}
    </select>
    {!whole&&<dialog ref={dialog} aria-labelledby={id+'-title'} className="m-auto w-[min(21rem,92vw)] rounded-2xl border border-border bg-card p-5 text-foreground shadow-lg backdrop:bg-slate-950/50">
      <h3 className="mb-3 font-bold" id={id+'-title'}>تخصيص {label}</h3>
      <input className={control} dir="ltr" ref={field} type="text" inputMode="decimal" autoComplete="off"
        aria-label="القيمة المخصّصة" aria-invalid={!valid} aria-describedby={id+'-hint'}
        value={draft} onChange={e=>setDraft(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();commit();}}}/>
      <p id={id+'-hint'} className="my-3 text-sm">أدخل قيمة من {min} إلى {max} بحد أقصى منزلتين عشريتين.</p>
      <div className="flex gap-2">
        <button type="button" className="min-h-11 flex-1 rounded-lg bg-primary text-primary-foreground disabled:opacity-50" disabled={!valid} onClick={commit}>تطبيق</button>
        <button type="button" className="min-h-11 flex-1 rounded-lg border border-border" onClick={()=>dialog.current?.close()}>إلغاء</button>
      </div>
    </dialog>}
  </div>;
}
