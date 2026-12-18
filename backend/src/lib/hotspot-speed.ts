/** Empty speed is intentional only when the operator explicitly selects open mode. */
export function parseHotspotSpeed(mode: unknown, value: unknown): string | null {
  if (mode === 'open') return value === undefined || value === '' ? '' : null;
  if (mode !== undefined && mode !== 'limited') return null;
  if (typeof value !== 'string' || !value.trim() || /[\r\n\x00-\x1f\x7f]/.test(value) || value.trim().length > 191) return null;
  // Keep existing RouterOS advanced rate strings compatible.
  if (mode === 'limited' && !/^[1-9][0-9]*(?:[kKmM])?\/[1-9][0-9]*(?:[kKmM])?(?:\s|$)/.test(value.trim())) return null;
  return value.trim();
}
export function hotspotRateReply(groupname: string, speed: string) {
  return speed.trim() ? [{ groupname, attribute: 'Mikrotik-Rate-Limit', op: ':=', value: speed }] : [];
}
export function hotspotRateCommand(speed: string): string {
  return '=rate-limit=' + speed.trim();
}
export function hotspotVoucherGroup(profileName: string, code: string): string {
  return 'hotspot-' + profileName.toLowerCase().replace(/[^a-z0-9]/g, '') + '-' + code;
}
