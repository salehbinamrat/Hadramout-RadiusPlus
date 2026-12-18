'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/kepegawaian/ui';
import { ShiftTab } from './ShiftTab';
import { LocationTab } from './LocationTab';
import { RosterTab } from './RosterTab';

const TABS = [
  { id: 'shift', label: 'الورديات' },
  { id: 'jadwal', label: 'الجدول' },
  { id: 'lokasi', label: 'مواقع العمل' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export default function ShiftPage() {
  const [tab, setTab] = useState<TabId>('shift');

  return (
    <div className="space-y-5">
      <PageHeader title="الورديات والجدول" description="إدارة ساعات العمل، توزيع الورديات حسب التاريخ، ونقاط المواقع المعتمدة لتسجيل الحضور." />

      <div role="tablist" className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors ${tab === t.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'shift' && <ShiftTab />}
      {tab === 'jadwal' && <RosterTab />}
      {tab === 'lokasi' && <LocationTab />}
    </div>
  );
}
