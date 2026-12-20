import { isIP } from 'node:net';

export function privateIPv4(value: string): boolean {
  if (isIP(value) !== 4) return false;
  const [a,b] = value.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

const keyPattern = /^[a-zA-Z0-9_-]{1,60}$/;

export const identityPattern = /^ut[a-zA-Z0-9_-]{3,96}$/;
const legacyBytes = 16_000;
const inventoryBytes = 120_000;
type Source = 'inventory' | 'legacy';
type State = 'ok' | 'missing' | 'invalid' | 'too-large' | 'conflict' | 'partial';

function configuration(source: Source, state: State, messageAr: string | null = null,
  endpoints = new Map<string, string>(), ids = new Map<string, string>()) {
  // Only this summary may be sent to an inventory viewer. Never include input
  // excerpts or parser exceptions, which can contain addresses and identities.
  return {
    configuration: Object.freeze({ source, state, messageAr }),
    endpoint: (key: string | null) => key ? endpoints.get(key) ?? null : null,
    identity: (key: string | null) => key ? ids.get(key) ?? null : null,
  };
}

function parse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}

// JSON.parse keeps the last value for duplicate fields. After checking that
// the document has a flat schema, count key separators outside JSON strings
// so repeated names (even with Unicode escapes) cannot silently win.
function memberCount(raw: string) {
  return raw.replace(/"(?:[^"\\]|\\.)*"/g, '').match(/:/g)?.length ?? 0;
}

function structuredInventory(raw: string) {
  if (Buffer.byteLength(raw, 'utf8') > inventoryBytes) {
    return configuration('inventory', 'too-large', 'تجاوز إعداد الصحون المنظّم حدّ 120,000 بايت. لم يُعتمد أي سجل.');
  }
  const rows = parse(raw);
  const invalid = () => configuration('inventory', 'invalid', 'إعداد الصحون المنظّم غير صالح. راجع بنية السجلات والمفاتيح والعناوين الخاصة وهويات الأجهزة.');
  if (!Array.isArray(rows) || !rows.length) return invalid();
  const endpoints = new Map<string, string>(), ids = new Map<string, string>();
  const hosts = new Set<string>(), devices = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== 3) return invalid();
    const { key, endpoint, deviceId } = row;
    if (typeof key !== 'string' || !keyPattern.test(key) || typeof endpoint !== 'string' || !privateIPv4(endpoint) ||
        typeof deviceId !== 'string' || !identityPattern.test(deviceId)) return invalid();
    if (endpoints.has(key)) return configuration('inventory', 'conflict', 'تكرّر مفتاح اتصال في إعداد الصحون. يجب أن ينفرد كل صحن بمفتاح.');
    if (hosts.has(endpoint)) return configuration('inventory', 'conflict', 'تكرّر عنوان مسار الإدارة. يجب أن ينفرد كل صحن بعنوان خاص.');
    if (devices.has(deviceId)) return configuration('inventory', 'conflict', 'تكرّرت هوية جهاز. اربط كل هوية بمسار واحد فقط.');
    endpoints.set(key, endpoint);
    ids.set(key, deviceId);
    hosts.add(endpoint);
    devices.add(deviceId);
  }
  if (memberCount(raw) !== rows.length * 3) {
    return configuration('inventory', 'conflict', 'تكرّر اسم حقل داخل سجل صحن. راجع مفاتيح السجلات.');
  }
  return configuration('inventory', 'ok', null, endpoints, ids);
}

function legacySettings(raw: string, valid: (v: string) => boolean) {
  const settings = new Map<string, string>();
  if (!raw) return { settings, state: 'ok' } as const;
  if (Buffer.byteLength(raw, 'utf8') > legacyBytes) return { settings, state: 'too-large' } as const;
  const obj = parse(raw);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { settings, state: 'invalid' } as const;
  const entries = Object.entries(obj);
  if (memberCount(raw) !== entries.length) return { settings, state: 'conflict' } as const;
  const counts = new Map<string, number>();
  for (const [, value] of entries) {
    if (typeof value === 'string') counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  for (const [key, value] of entries) {
    if (keyPattern.test(key) && typeof value === 'string' && counts.get(value) === 1 && valid(value)) settings.set(key, value);
  }
  return { settings, state: settings.size === entries.length ? 'ok' : 'partial' } as const;
}

export function uniqueSettings(raw: string, valid: (value: string) => boolean) {
  const { settings, state } = legacySettings(raw, valid);
  return Object.assign((key: string | null) => key ? settings.get(key) ?? null : null, { state });
}

function legacyInventory(endpoints: string, ids: string) {
  const routes = legacySettings(endpoints, privateIPv4);
  const devices = legacySettings(ids, value => identityPattern.test(value));
  const states = [routes.state, devices.state];
  if (states.includes('too-large')) {
    return configuration('legacy', 'too-large', 'تجاوز إعداد المسارات أو الهويات القديم 16,000 بايت. انقل الإعدادين إلى قائمة الصحون المنظّمة.');
  }
  if (states.includes('invalid')) return configuration('legacy', 'invalid', 'تعذّرت قراءة إعداد المسارات أو الهويات القديم. راجع صيغة JSON.');
  if (states.includes('conflict')) return configuration('legacy', 'conflict', 'تكرّر مفتاح في إعداد المسارات أو الهويات القديم. صحّح المفاتيح قبل الفحص.');
  if (states.includes('partial')) {
    return configuration('legacy', 'partial', 'استُبعدت مسارات أو هويات مكرّرة أو غير صالحة من الإعداد القديم.',
      routes.settings, devices.settings);
  }
  if (!routes.settings.size && !devices.settings.size) {
    return configuration('legacy', 'missing', 'لم تُضبط مسارات الإدارة وهويات الصحون بعد.');
  }
  return configuration('legacy', 'ok', null, routes.settings, devices.settings);
}

export function compileStarlinkInventory(endpoints: string, ids: string, inventory = '') {
  if (!inventory) return legacyInventory(endpoints, ids);
  if (endpoints || ids) {
    return configuration('inventory', 'conflict', 'اختَر مصدرًا واحدًا لإعداد الصحون. أزل الإعدادين القديمين قبل تفعيل القائمة المنظّمة.');
  }
  return structuredInventory(inventory);
}

// A change to any environment value invalidates the whole selection, even
// when a probe is still in progress. No route is compiled per inventory row.
let compiled: { endpoints: string; ids: string; inventory: string; value: ReturnType<typeof compileStarlinkInventory> } | undefined;
export function configuredStarlinkInventory() {
  const endpoints = process.env.HADRAMOUT_STARLINK_ENDPOINTS || '';
  const ids = process.env.HADRAMOUT_STARLINK_DEVICE_IDS || '';
  const inventory = process.env.HADRAMOUT_STARLINK_INVENTORY || '';
  if (!compiled || compiled.endpoints !== endpoints || compiled.ids !== ids || compiled.inventory !== inventory) {
    compiled = { endpoints, ids, inventory, value: compileStarlinkInventory(endpoints, ids, inventory) };
  }
  return compiled.value;
}

export function approvedStarlinkEndpoint(key: string | null, raw?: string) {
  return raw === undefined ? configuredStarlinkInventory().endpoint(key) : uniqueSettings(raw, privateIPv4)(key);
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
