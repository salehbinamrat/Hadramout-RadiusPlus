export const HADRAMOUT_NAME = 'حضرموت راديوس';

/** Replace only known upstream defaults for display. Preserve custom company names and stored data. */
export function displayCompanyName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return HADRAMOUT_NAME;
  const trimmed = value.trim();
  return /^(?:salfanet[\s-]+radius|حضرموت رايدوس)$/i.test(trimmed) ? HADRAMOUT_NAME : trimmed;
}

export function displayCompanyFooter(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  const trimmed = value.trim();
  if (/^(?:powered\s+by\s+|بدعم من\s+|didukung oleh\s+)?salfanet[\s-]+radius$/i.test(trimmed)) return 'بدعم من ' + HADRAMOUT_NAME;
  if (/^salfanet[\s-]+radius\s+بدعم من$/i.test(trimmed)) return 'بدعم من ' + HADRAMOUT_NAME;
  return trimmed;
}

/** Display only: do not change query periods or company time zone. */
export function arabicDashboardDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('ar-YE-u-nu-latn-ca-gregory', { timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(date);
}

/** A tenant may customize its network name but cannot replace the product identity. */
export function displayTenantName(value: unknown): string {
  const name = displayCompanyName(value);
  return name === HADRAMOUT_NAME || /^hadramout[\s-]+radius$/i.test(name) ? '' : name;
}
