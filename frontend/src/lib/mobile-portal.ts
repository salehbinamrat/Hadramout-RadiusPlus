export const PORTALS = {
  admin: { label: 'الإدارة وموظفو المكتب', path: '/admin/login' },
  technician: { label: 'الفنيون', path: '/technician/login' },
  collector: { label: 'المحصلون', path: '/collector/login' },
  agent: { label: 'موزعو الكروت', path: '/agent' },
  customer: { label: 'المشتركون', path: '/customer/login' },
} as const;
export type PortalKey = keyof typeof PORTALS;

// Suggest the appliance's local CA only on its supported address and standard port.
export function localAddress(value: string) {
  try {
    const url = new URL(value.includes('://') ? value : 'https://' + value);
    return ['http:', 'https:'].includes(url.protocol) && !url.port &&
      /^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(url.hostname);
  } catch { return false; }
}

export async function copyLink(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // LAN panels may be outside a secure browser context.
    const el = document.createElement('textarea');
    el.value = text;
    el.readOnly = true;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    try {
      el.select();
      el.setSelectionRange(0, text.length);
      return document.execCommand('copy');
    } catch { return false; }
    finally { el.remove(); }
  }
}
