'use client';

import { X } from 'lucide-react';
import type { MapEntity } from './UnifiedNetworkMap';

/** Render only the fields returned by the scoped map. The legacy editor
 * addressed separate fibre tables that have no supported write endpoint. */
export default function NetworkNodePanel({ entity, onClose }: { entity: MapEntity; onClose: () => void }) {
  const rows = [
    ['النوع', entity.type === 'CUSTOMER' ? 'مشترك' : entity.type],
    ['الحالة', entity.status],
    ['المعرّف', entity.username ?? entity.code],
    ['العنوان', entity.address],
    ['الإحداثيات', entity.latitude.toFixed(5) + ', ' + entity.longitude.toFixed(5)],
    ['الباقة', entity.package],
    ['السرعة', entity.speed],
    ['نقطة التوزيع', entity.odpName],
    ['عدد المنافذ', entity.metadata?.portCount],
    ['منفذ PON', entity.metadata?.ponPort],
  ];
  return (
    <aside dir="rtl" aria-label="تفاصيل الموقع" className="absolute inset-y-0 right-0 z-[700] w-full max-w-sm bg-card p-4 text-foreground shadow-xl overflow-y-auto">
      <header className="flex items-center justify-between gap-3 mb-3">
        <h2 className="text-lg font-bold break-all">{entity.name}</h2>
        <button className="p-3 rounded-lg hover:bg-muted" onClick={onClose} aria-label="إغلاق"><X className="w-5 h-5" /></button>
      </header>
      <dl className="divide-y divide-border">
        {rows.map(([name, value]) => value == null || value === '' ? null :
          <div key={String(name)} className="flex justify-between gap-4 py-3 text-sm">
            <dt className="text-muted-foreground">{String(name)}</dt>
            <dd className="break-all"><bdi>{String(value)}</bdi></dd>
          </div>)}
      </dl>
      <p className="text-sm text-muted-foreground mt-4">{entity.type === 'CUSTOMER'
        ? 'إدارة المودم عن بُعد غير مدعومة في هذه الخريطة.'
        : 'هذا الموقع للعرض فقط. لا تتوفر خدمة تعديل نقاط الألياف في هذا الإصدار.'}</p>
    </aside>
  );
}
