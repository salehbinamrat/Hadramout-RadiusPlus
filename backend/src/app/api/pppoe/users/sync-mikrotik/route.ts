import type { NextRequest } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter, type OperatorScope } from '@/server/auth/tenant-scope';
import { existingSyncUsers, readSyncAccounts, syncForbidden, syncJson, syncRouter, type SyncRouter } from '../_sync';
import { requirePermission, requireAnyPermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { generateUniqueReferralCode } from '@/server/services/referral.service';
import { reloadFreeRadius } from '@/server/services/radius/freeradius.service';
import { nowWIB } from '@/lib/timezone';
import { decryptSecret } from '@/server/crypto/secret-vault';

async function generateCustomerId(): Promise<string> {
  const co = await prisma.company.findFirst({ select: { customerIdPrefix: true } });
  const prefix = (co as any)?.customerIdPrefix?.trim() || '';
  while (true) {
    const candidate = prefix + (Math.floor(10000000 + Math.random() * 90000000)).toString();
    const exists = await prisma.pppoeUser.findUnique({ where: { customerId: candidate }, select: { id: true } });
    if (!exists) return candidate;
  }
}

interface MikrotikPPPoESecret {
  '.id': string;
  name: string;
  password: string;
  service: string;
  profile: string;
  'caller-id'?: string;
  'remote-address'?: string;
  comment?: string;
  disabled?: string;
}

interface SyncResult {
  success: boolean;
  message: string;
  stats: {
    total: number;
    imported: number;
    skipped: number;
    failed: number;
  };
  imported: Array<{
    username: string;
    profile: string;
  }>;
  skipped: Array<{
    username: string;
    reason: string;
  }>;
  errors: Array<{
    username: string;
    error: string;
  }>;
}

async function readSecrets(
  scope: OperatorScope, router: SyncRouter, importing: boolean, selected?: Set<string>,
) {
  const fields = 'name,profile,service,remote-address,disabled' + (importing ? ',password,caller-id,comment' : '');
  const secrets = await readSyncAccounts<MikrotikPPPoESecret>(router, decryptSecret(router.password || ''), fields);
  const candidates = secrets.filter(s => typeof s.name === 'string' && s.name.trim() &&
    (!selected || selected.has(s.name)) && (!s.service || s.service === 'pppoe' || s.service === 'any'));
  const owners = await existingSyncUsers(candidates.map(s => s.name));
  const visible = candidates.filter(s => scope.isGlobal || !owners.has(s.name.toLowerCase()) ||
    owners.get(s.name.toLowerCase()) === router.id);
  return { secrets: visible, owners };
}

// GET - Preview PPPoE secrets from MikroTik (without importing)
export async function GET(request: NextRequest) {
  try {
    // Preview serves both network roles (TECHNICIAN: network.view) and
    // customer roles (CUSTOMER_SERVICE: customers.view) who can import via POST
    const authCheck = await requireAnyPermission(['network.view', 'customers.view']);
    if (!authCheck.authorized) return authCheck.response;
    const { searchParams } = new URL(request.url);
    const routerId = searchParams.get('routerId');

    if (typeof routerId !== 'string' || !routerId.trim()) {
      return syncJson({
        success: false,
        error: 'Router ID is required'
      }, { status: 400 });
    }

    const scope = await resolveSessionOperatorScope(authCheck.session);
    // Unregistered router accounts have no branch evidence.
    if (scope.allowedAreaId || !canAccessRouter(scope, routerId)) return syncForbidden();
    const router = await syncRouter(scope, routerId);
    if (!router) return syncJson({ success: false, error: 'Router unavailable' }, { status: 404 });

    const { secrets, owners } = await readSecrets(scope, router, false);
    const existing = secrets.filter(s => owners.has(s.name.toLowerCase())).length;

    return syncJson({
      success: true,
      router: {
        id: router.id,
        name: router.name,
        ipAddress: router.ipAddress || router.nasname,
      },
      data: {
        total: secrets.length,
        new: secrets.length - existing,
        existing,
        secrets: secrets.map(s => ({
          username: s.name,
          profile: s.profile,
          service: s.service,
          remoteAddress: s['remote-address'] || null,
          disabled: s.disabled === 'true' || s.disabled === 'yes',
          isNew: !owners.has(s.name.toLowerCase()),
        })),
      },
    });
  } catch {
    return syncJson({
      success: false,
      error: 'Failed to fetch PPPoE secrets from MikroTik'
    }, { status: 500 });
  }
}

// POST - Import/Sync PPPoE secrets from MikroTik to database
export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('customers.edit');
    if (!authCheck.authorized) return authCheck.response;
    const body = await request.json();
    const {
      routerId,
      profileId,
      selectedUsernames, // Optional: only import selected users
      syncToRadius = true,
    } = body;

    if (typeof routerId !== 'string' || !routerId.trim()) {
      return syncJson({
        success: false,
        error: 'Router ID is required'
      }, { status: 400 });
    }

    if (typeof profileId !== 'string' || !profileId.trim()) {
      return syncJson({
        success: false,
        error: 'Profile ID is required for mapping'
      }, { status: 400 });
    }

    if (typeof syncToRadius !== 'boolean' || (selectedUsernames !== undefined &&
        (!Array.isArray(selectedUsernames) || !selectedUsernames.length ||
        selectedUsernames.some(name => typeof name !== 'string' || !name.trim())))) {
      return syncJson({ success: false, error: 'Invalid import selection' }, { status: 400 });
    }

    const scope = await resolveSessionOperatorScope(authCheck.session);
    // Unregistered router accounts have no branch evidence.
    if (scope.allowedAreaId || !canAccessRouter(scope, routerId)) return syncForbidden();
    const router = await syncRouter(scope, routerId);
    if (!router) return syncJson({ success: false, error: 'Router unavailable' }, { status: 404 });

    const profile = await prisma.pppoeProfile.findUnique({
      where: { id: profileId },
      select: { name: true, groupName: true, price: true, validityUnit: true, validityValue: true },
    });

    if (!profile) {
      return syncJson({
        success: false,
        error: 'Profile not found'
      }, { status: 404 });
    }

    const selected = selectedUsernames === undefined ? undefined : new Set<string>(selectedUsernames);
    const { secrets: secretsToImport, owners } = await readSecrets(scope, router, true, selected);

    const result: SyncResult = {
      success: true,
      message: '',
      stats: {
        total: secretsToImport.length,
        imported: 0,
        skipped: 0,
        failed: 0,
      },
      imported: [],
      skipped: [],
      errors: [],
    };

    const calculateExpiry = () => {
      const now = nowWIB();
      if (profile.validityUnit === 'MONTHS') {
        now.setUTCMonth(now.getUTCMonth() + profile.validityValue);
      } else {
        now.setUTCDate(now.getUTCDate() + profile.validityValue);
      }
      return now;
    };

    let radiusSynced = 0;
    // Process each secret
    for (const secret of secretsToImport) {
      // Skip if user already exists
      if (owners.has(secret.name.toLowerCase())) {
        result.skipped.push({
          username: secret.name,
          reason: 'Already exists in database',
        });
        result.stats.skipped++;
        continue;
      }

      // Skip disabled users
      if (secret.disabled === 'true' || secret.disabled === 'yes') {
        result.skipped.push({
          username: secret.name,
          reason: 'Disabled in MikroTik',
        });
        result.stats.skipped++;
        continue;
      }

      try {
        if (typeof secret.password !== 'string' || !secret.password) throw new Error('Missing account credential');
        const userId = crypto.randomUUID();
        const expiredAt = calculateExpiry();
        const customerId = await generateCustomerId();

        const imported = await prisma.pppoeUser.create({
          select: { id: true, updatedAt: true },
          data: {
            id: userId,
            username: secret.name,
            password: secret.password,
            customerId,
            profileId: profileId,
            snapshotMonthlyPrice: profile.price,
            routerId: routerId,
            name: secret.comment || secret.name,
            phone: '',
            email: null,
            address: null,
            latitude: null,
            longitude: null,
            ipAddress: secret['remote-address'] || null,
            macAddress: secret['caller-id'] || null,
            comment: `Imported from MikroTik (${router.name}) - Original profile: ${secret.profile}`,
            status: 'active',
            expiredAt: expiredAt,
            syncedToRadius: false,
            referralCode: await generateUniqueReferralCode(),
          },
        });

        // Sync to RADIUS if enabled
        if (syncToRadius) {
          try {
            // Keep the original import on a failed sync, but never leave partially rewritten credentials.
            await prisma.$transaction(async tx => {
              const claimed = await tx.pppoeUser.updateMany({
                where: { id: imported.id, updatedAt: imported.updatedAt, routerId, username: secret.name },
                data: { syncedToRadius: true, lastSyncAt: new Date() },
              });
              if (claimed.count !== 1) throw new Error('Import target changed');
              const identity = { username: secret.name, nas_identifier: routerId };
              await tx.radcheck.deleteMany({ where: { ...identity, attribute: 'Cleartext-Password' } });
              await tx.radusergroup.deleteMany({ where: identity });
              await tx.radreply.deleteMany({ where: { ...identity, attribute: 'Framed-IP-Address' } });
              await tx.radcheck.create({
                data: { ...identity, attribute: 'Cleartext-Password', op: ':=', value: secret.password },
              });
              await tx.radusergroup.create({
                data: { ...identity, groupname: profile.groupName, priority: 0 },
              });
              if (secret['remote-address']) {
                await tx.radreply.create({
                  data: { ...identity, attribute: 'Framed-IP-Address', op: ':=', value: secret['remote-address'] },
                });
              }
            });
            radiusSynced++;
          } catch {
            result.errors.push({ username: secret.name, error: 'Imported, but RADIUS sync failed' });
            // Continue without failing - user is created but not synced
          }
        }

        result.imported.push({
          username: secret.name,
          profile: profile.name,
        });
        result.stats.imported++;
      } catch {
        result.errors.push({
          username: secret.name,
          error: 'Failed to import account',
        });
        result.stats.failed++;
      }
    }

    result.message = `Sync completed. Imported: ${result.stats.imported}, Skipped: ${result.stats.skipped}, Failed: ${result.stats.failed}`;

    // Reload FreeRADIUS if any users were synced to RADIUS
    if (radiusSynced > 0) {
      try {
        await reloadFreeRadius();
      } catch {
        console.warn('FreeRADIUS reload failed after MikroTik import');
      }
    }

    return syncJson(result);
  } catch {
    return syncJson({
      success: false,
      error: 'Failed to sync PPPoE secrets from MikroTik'
    }, { status: 500 });
  }
}
