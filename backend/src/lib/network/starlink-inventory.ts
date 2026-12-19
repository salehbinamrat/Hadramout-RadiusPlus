import { isIP } from 'node:net';

export function privateIPv4(value: string): boolean {
  if (isIP(value) !== 4) return false;
  const [a,b] = value.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

const keyPattern = /^[a-zA-Z0-9_-]{1,60}$/;

// Compile once per inventory read. Ambiguous routes and identities must stay unavailable.
export function uniqueSettings(raw: string, valid: (value:string)=>boolean) {
  const settings = new Map<string,string>();
  if (raw && raw.length <= 16000) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const counts = new Map<string,number>();
        for (const v of Object.values(obj)) {
          if (typeof v === 'string') counts.set(v,(counts.get(v) ?? 0) + 1);
        }
        for (const [k,v] of Object.entries(obj)) {
          if (keyPattern.test(k) && typeof v === 'string' && counts.get(v) === 1 && valid(v)) settings.set(k,v);
        }
      }
    } catch { /* malformed configuration leaves the route disabled */ }
  }
  return (key:string|null) => key ? settings.get(key) ?? null : null;
}

export function approvedStarlinkEndpoint(key: string | null, raw = process.env.HADRAMOUT_STARLINK_ENDPOINTS || '') {
  return uniqueSettings(raw,privateIPv4)(key);
}

export function inventoryQuery(params: URLSearchParams) {
  const rawPage = params.get('page') ?? '1';
  const query = (params.get('q') ?? '').trim();
  if (!/^[1-9][0-9]{0,5}$/.test(rawPage) || query.length > 100) return null;
  const page = Number(rawPage);
  // Retain the old unpaged response for existing callers with a small inventory.
  const limit = params.has('page') || params.has('q') ? 24 : 500;
  const contains = query.replace(/[\\%_]/g, '\\$&');
  const where = query ? { OR: [
    {name:{contains}}, {site:{contains}}, {endpointKey:{contains}}, {kitNumber:{contains}},
  ] } : {};
  return {where,page,limit,skip:(page-1)*limit};
}

export function terminalVersion(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value) throw Error('invalid version');
  return new Date(value);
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
