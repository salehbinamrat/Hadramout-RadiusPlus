'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { retired } from '../navigation-access';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/permissions';

const ITEMS = [
  { href: '/admin/kepegawaian/karyawan', label: 'الموظفون', perm: PERMISSIONS.ATTENDANCE_VIEW },
  { href: '/admin/kepegawaian/shift', label: 'الورديات والجداول', perm: PERMISSIONS.ATTENDANCE_VIEW },
  { href: '/admin/kepegawaian/absensi', label: 'الحضور', perm: PERMISSIONS.ATTENDANCE_VIEW },
  { href: '/admin/kepegawaian/pelacakan', label: 'التتبع', perm: PERMISSIONS.TRACKING_VIEW },
  { href: '/admin/kepegawaian/laporan', label: 'التقارير', perm: PERMISSIONS.ATTENDANCE_VIEW },
  { href: '/admin/kepegawaian/gaji', label: 'الرواتب', perm: PERMISSIONS.PAYROLL_VIEW },
  { href: '/admin/kepegawaian/kasbon', label: 'السلف', perm: PERMISSIONS.PAYROLL_VIEW },
];

export default function KepegawaianLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { hasPermission, loading } = usePermissions();
  const visible = loading ? [] : ITEMS.filter((i) => !retired(i.href) && hasPermission(i.perm));

  return (
    <div dir="rtl" className="mx-auto max-w-7xl space-y-6">
      <nav aria-label="قائمة شؤون الموظفين" className="-mx-4 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ul className="flex min-w-max gap-1">
          {visible.map((i) => {
            const active = pathname === i.href || pathname.startsWith(`${i.href}/`);
            return (
              <li key={i.href}>
                <Link
                  href={i.href}
                  aria-current={active ? 'page' : undefined}
                  className={`-mb-px block whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                >
                  {i.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {children}
    </div>
  );
}
