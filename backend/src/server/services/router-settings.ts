import { z } from 'zod';
import type { router } from '@prisma/client';
import { RouterOSAPI } from 'node-routeros';
import { decryptSecretSafe, encryptSecretIfConfigured } from '@/server/crypto/secret-vault';

const text = z.string().trim().max(191);
const numeric = z.union([z.number(), z.string().trim().min(1)]).transform(value => Number(value)).pipe(z.number().finite());
const coordinate = (limit: number) => z.union([
  z.null(), z.literal('').transform(() => null), numeric.pipe(z.number().min(-limit).max(limit)),
]);

// Legacy clients send the whole form, including empty redacted credentials.
// Only an explicitly supplied, non-blank replacement changes a credential.
export const routerFields = z.object({
  name: text.min(1),
  type: z.enum(['mikrotik', 'gateway', 'other']),
  ipAddress: text.min(1),
  nasIpAddress: text,
  nasname: text,
  authMode: z.enum(['radius', 'local']),
  port: numeric.pipe(z.number().int().min(1).max(65535)),
  username: text.nullable(),
  password: z.string().max(191).nullable(),
  secret: text.nullable(),
  latitude: coordinate(90),
  longitude: coordinate(180),
  description: text.nullable(),
  vpnClientId: text.nullable(),
  isActive: z.boolean(),
}).partial();

export const createRouterFields = routerFields.required({ name: true, ipAddress: true });
export const updateRouterFields = routerFields.extend({
  id: text.min(1), expectedUpdatedAt: z.string().datetime().optional(),
});

type Editable = Pick<router, 'name' | 'type' | 'authMode' | 'ipAddress' | 'nasname' | 'port' | 'username'
  | 'password' | 'secret' | 'latitude' | 'longitude' | 'description' | 'vpnClientId' | 'isActive'>;

export function changedRouterFields(current: router, values: z.infer<typeof updateRouterFields>) {
  const data: Partial<Editable> = {};
  function change<K extends keyof Editable>(key: K, value: Editable[K] | undefined) {
    if (value !== undefined && value !== current[key]) data[key] = value;
  }
  change('name', values.name);
  change('type', values.type);
  change('ipAddress', values.ipAddress);
  // A router's API host and its RADIUS source address can be different.
  change('nasname', values.nasIpAddress || values.nasname || undefined);
  change('isActive', values.isActive);
  change('description', values.description === '' ? null : values.description);
  change('latitude', values.latitude);
  change('longitude', values.longitude);
  change('vpnClientId', values.vpnClientId === '' ? null : values.vpnClientId);
  change('secret', values.secret || undefined);
  if ((data.type ?? current.type) === 'mikrotik') {
    change('authMode', values.authMode);
    change('port', values.port);
    change('username', values.username || undefined);
    if (values.password?.trim()) data.password = encryptSecretIfConfigured(values.password);
  }
  return data;
}

/** A failed probe must never expose transport diagnostics or leave a socket open. */
export async function verifyRouterApi(settings: Pick<Editable, 'ipAddress' | 'username' | 'port' | 'password'>) {
  if (!settings.username || !settings.password) return false;
  let client: RouterOSAPI | undefined;
  try {
    client = new RouterOSAPI({
      host: settings.ipAddress, user: settings.username, password: decryptSecretSafe(settings.password),
      port: settings.port, timeout: 5,
    });
    await client.connect();
    const identity = await client.write('/system/identity/print');
    return !!identity?.[0]?.name;
  } catch {
    return false;
  } finally {
    try { await client?.close(); } catch { /* connection already closed */ }
  }
}
