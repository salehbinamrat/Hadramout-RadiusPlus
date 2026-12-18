import { HADRAMOUT_NAME, displayTenantName } from '@/lib/hadramout-display-brand';

/** Product identity is not a tenant setting. Tenant identity remains separate. */
export function HadramoutBrand({ companyName, compact = false }: { companyName?: string | null; compact?: boolean }) {
  const tenant = displayTenantName(companyName);
  return (
    <span className="block min-w-0 max-w-full leading-tight" data-system-brand="hadramout">
      <span lang="ar" dir="rtl" className={compact ? 'block text-[13px] font-bold leading-tight' : 'block font-extrabold leading-tight'}>{HADRAMOUT_NAME}</span>
      <span lang="en" dir="ltr" className={compact ? 'block text-[10px] font-semibold leading-tight opacity-90' : 'block text-[0.5em] font-semibold leading-tight opacity-90'}>Hadramout Radius</span>
      {tenant && (
        <span dir="auto" title={tenant} className={compact ? 'mt-0.5 block truncate text-[11px] font-normal leading-tight opacity-90' : 'mt-1 block max-w-full break-words text-sm font-medium leading-snug opacity-90'} data-tenant-brand>{tenant}</span>
      )}
    </span>
  );
}
