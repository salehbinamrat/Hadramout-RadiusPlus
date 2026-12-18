'use client';
import { Grid2X2, Table2 } from 'lucide-react';
export type HotspotView = 'cards' | 'table';
export default function HotspotDisplayMode({value,onChange}:{value:HotspotView;onChange:(next:HotspotView)=>void}){
 return <div role="group" aria-label="طريقة العرض" dir="rtl" className="inline-flex rounded-lg border border-border bg-muted p-1 gap-1">
  <button type="button" aria-pressed={value==='cards'} onClick={()=>onChange('cards')} className={`inline-flex items-center gap-1 rounded-md px-3 py-2 text-xs font-medium ${value==='cards'?'bg-primary text-primary-foreground':'text-muted-foreground hover:bg-card'}`}><Grid2X2 className="size-4" aria-hidden/>بطاقات</button>
  <button type="button" aria-pressed={value==='table'} onClick={()=>onChange('table')} className={`inline-flex items-center gap-1 rounded-md px-3 py-2 text-xs font-medium ${value==='table'?'bg-primary text-primary-foreground':'text-muted-foreground hover:bg-card'}`}><Table2 className="size-4" aria-hidden/>جدول</button>
 </div>;
}
