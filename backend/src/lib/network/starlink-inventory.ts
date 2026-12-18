import { isIP } from 'node:net';

export function privateIPv4(value: string): boolean {
  if (isIP(value) !== 4) return false;
  const [a,b] = value.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function approvedStarlinkEndpoint(key: string | null, raw = process.env.HADRAMOUT_STARLINK_ENDPOINTS || ''): string | null {
  if (!key || !/^[a-zA-Z0-9_-]{1,60}$/.test(key) || raw.length > 16000) return null;
  try {
    const entries: unknown = JSON.parse(raw);
    if (!entries || typeof entries !== 'object' || Array.isArray(entries) || !Object.hasOwn(entries, key)) return null;
    const values = entries as Record<string, unknown>;
    const value = values[key];
    // Do not attribute a single route to multiple terminals.
    if (typeof value !== 'string' || !privateIPv4(value) || Object.values(values).filter(v => v === value).length !== 1) return null;
    return value;
  } catch { return null; }
}

export function parseTerminal(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid');
  const v = input as Record<string, unknown>;
  if (Object.keys(v).some(k => !['name','site','kitNumber','endpointKey','latitude','longitude','notes'].includes(k))) throw new Error('invalid');
  function str(key: string, max: number, required = false): string | null {
    const raw = v[key];
    if (raw == null && !required) return null;
    if (typeof raw !== 'string') throw new Error('invalid');
    const value = raw.trim();
    if (value.length > max || (required && !value) || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('invalid');
    return value || null;
  }
  function coord(key: string, max: number): number | null {
    const value = v[key];
    if (value == null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > max) throw new Error('invalid');
    return value;
  }
  const name = str('name',100,true)!;
  const site = str('site',120,true)!;
  const kitNumber = str('kitNumber',100);
  const endpointKey = str('endpointKey',60);
  if (endpointKey && !/^[a-zA-Z0-9_-]+$/.test(endpointKey)) throw new Error('invalid');
  const latitude = coord('latitude',90);
  const longitude = coord('longitude',180);
  if ((latitude === null) !== (longitude === null)) throw new Error('invalid');
  return {name,site,kitNumber,endpointKey,latitude,longitude,notes:str('notes',1000)};
}
