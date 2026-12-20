import type { NextRequest } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, canAccessRouter } from '@/server/auth/tenant-scope';
import { existingSyncUsers, readSyncAccounts, syncForbidden, syncJson, syncRouter } from '../_sync';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { getMikrotikProfileName, managePppSecret } from '@/server/services/mikrotik/ppp-secret.service';
import { decryptSecret } from '@/server/crypto/secret-vault';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

interface MtSecret {
  '.id': string;
  name: string;
  password: string;
  service: string;
  profile: string;
  disabled: string;
  'remote-address'?: string;
}

interface DiffEntry {
  username: string;
  routerId: string;
  routerName: string;
  type: 'missing_in_mikrotik' | 'missing_in_db' | 'password_mismatch' | 'profile_mismatch' | 'status_mismatch';
  /** Orphan accounts have no verified local owner, even with a legacy comment. */
  deletable?: boolean;
  db: {
    profile?: string;
    status?: string;
  };
  mikrotik: {
    profile?: string;
    disabled?: string;
  };
  message: string;
}

interface SyncAuditResponse {
  success: boolean;
  router: { id: string; name: string; ipAddress: string; authMode: string };
  stats: {
    dbCount: number;
    mtCount: number;
    matched: number;
    missingInMikrotik: number;
    missingInDb: number;
    passwordMismatch: number;
    profileMismatch: number;
    statusMismatch: number;
  };
  differences: DiffEntry[];
  error?: string;
}

/**
 * GET /api/pppoe/users/sync-audit?routerId=xxx
 * Compare PPPoE users in DB vs PPP secrets in MikroTik.
 * Shows differences: missing, password mismatch, profile mismatch, status mismatch.
 */
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { searchParams } = new URL(request.url);
    const routerId = searchParams.get('routerId');

    if (typeof routerId !== 'string' || !routerId.trim()) {
      return syncJson({ success: false, error: 'Router ID is required' }, { status: 400 });
    }

    const scope = await resolveSessionOperatorScope(authCheck.session);
    if (!canAccessRouter(scope, routerId)) return syncForbidden();
    const filter = buildPppoeScopeWhere(scope, routerId);
    if (!filter.allowed) return syncForbidden();
    const router = await syncRouter(scope, routerId);
    if (!router) {
      return syncJson({ success: false, error: 'Router unavailable' }, { status: 404 });
    }

    const dbUsers = await prisma.pppoeUser.findMany({
      where: {
        ...filter.where,
        routerId: router.id,
        status: { in: ['active', 'isolated'] },
      },
      select: {
        username: true,
        password: true,
        status: true,
        profileId: true,
        profile: { select: { id: true, groupName: true, name: true, mikrotikProfileName: true } },
      },
    });

    let mtSecrets: MtSecret[];
    try {
      mtSecrets = await readSyncAccounts<MtSecret>(
        router, decryptSecret(router.password || ''), 'name,password,profile,disabled',
      );
    } catch {
      // A failed read must not turn every subscriber into a proposed creation.
      return syncJson({ success: false, error: 'Failed to read MikroTik accounts' }, { status: 502 });
    }

    const dbMap = new Map(dbUsers.map(u => [u.username, u]));
    // An unregistered device account cannot be attributed to a branch.
    if (scope.allowedAreaId) mtSecrets = mtSecrets.filter(s => dbMap.has(s.name));
    const mtMap = new Map(mtSecrets.map(s => [s.name, s]));

    const differences: DiffEntry[] = [];
    let matched = 0;

    for (const dbUser of dbUsers) {
      const mtSecret = mtMap.get(dbUser.username);

      if (!mtSecret) {
        differences.push({
          username: dbUser.username,
          routerId: router.id,
          routerName: router.name,
          type: 'missing_in_mikrotik',
          db: {
            profile: dbUser.profile?.groupName || dbUser.profile?.name || '',
            status: dbUser.status,
          },
          mikrotik: {},
          message: `المشترك موجود في قاعدة البيانات وغير موجود في MikroTik (الباقة: ${dbUser.profile?.groupName || dbUser.profile?.name || 'بدون باقة'})`,
        });
        continue;
      }

      // Compare password
      const mtPassword = mtSecret.password || '';
      if (dbUser.password !== mtPassword) {
        differences.push({
          username: dbUser.username,
          routerId: router.id,
          routerName: router.name,
          type: 'password_mismatch',
          db: {},
          mikrotik: {},
          message: `تختلف كلمة المرور المسجلة في النظام عن إعدادات MikroTik`,
        });
      }

      // Compare profile
      const expectedMtProfile = dbUser.profile
        ? (dbUser.profile.mikrotikProfileName || dbUser.profile.groupName || dbUser.profile.name)
        : '';
      const actualMtProfile = mtSecret.profile || '';
      if (expectedMtProfile && actualMtProfile && expectedMtProfile !== actualMtProfile) {
        differences.push({
          username: dbUser.username,
          routerId: router.id,
          routerName: router.name,
          type: 'profile_mismatch',
          db: { profile: expectedMtProfile, status: dbUser.status },
          mikrotik: { profile: actualMtProfile },
          message: `الباقة المسجلة ${expectedMtProfile}، وعلى الراوتر ${actualMtProfile}`,
        });
      } else if (!expectedMtProfile && actualMtProfile && dbUser.status === 'isolated') {
        // Isolated user might have isolir profile in MikroTik — that's expected
        // Skip if the MT profile is an isolir profile
      } else if (!expectedMtProfile && actualMtProfile) {
        differences.push({
          username: dbUser.username,
          routerId: router.id,
          routerName: router.name,
          type: 'profile_mismatch',
          db: { profile: '(بدون باقة)', status: dbUser.status },
          mikrotik: { profile: actualMtProfile },
          message: `المشترك بدون باقة في قاعدة البيانات ولكن لديه الباقة "${actualMtProfile}" في MikroTik`,
        });
      }

      // Compare status (disabled state)
      const mtDisabled = mtSecret.disabled === 'true' || mtSecret.disabled === 'yes';
      const dbIsolated = dbUser.status === 'isolated';
      if (mtDisabled !== dbIsolated) {
        // Only flag if the mismatch is significant:
        // - DB active but MT disabled → problem
        // - DB isolated but MT enabled → problem
        differences.push({
          username: dbUser.username,
          routerId: router.id,
          routerName: router.name,
          type: 'status_mismatch',
          db: { status: dbUser.status },
          mikrotik: { disabled: mtSecret.disabled },
          message: `حالة الحساب في النظام ${dbUser.status}، وقيمة التعطيل على الراوتر ${mtSecret.disabled}`,
        });
      }

      // If no differences found, count as matched
      if (dbUser.password === mtPassword &&
          (expectedMtProfile === actualMtProfile || (!expectedMtProfile && !actualMtProfile)) &&
          mtDisabled === dbIsolated) {
        matched++;
      }
    }

    // A secret is "not in the database" only when no customer has that username at all, on any
    // router and in any status. Stopped and blocked customers keep a disabled secret on purpose.
    const candidateNames = mtSecrets.filter(x => !dbMap.has(x.name)).map(x => x.name);
    const knownNames = await existingSyncUsers(candidateNames);
    if (!scope.isGlobal) {
      mtSecrets = mtSecrets.filter(s => !knownNames.has(s.name.toLowerCase()) ||
        knownNames.get(s.name.toLowerCase()) === router.id);
    }

    // Check MikroTik secrets not in DB
    for (const mtSecret of mtSecrets) {
      if (!dbMap.has(mtSecret.name) && !knownNames.has(mtSecret.name.toLowerCase())) {
        differences.push({
          username: mtSecret.name,
          routerId: router.id,
          routerName: router.name,
          type: 'missing_in_db',
          deletable: false,
          db: {},
          mikrotik: {
            profile: mtSecret.profile,
            disabled: mtSecret.disabled,
          },
          message: `الحساب موجود في MikroTik وغير موجود في قاعدة البيانات (الباقة: ${mtSecret.profile || 'default'}، معطل: ${mtSecret.disabled})`,
        });
      }
    }

    const stats = {
      dbCount: dbUsers.length,
      mtCount: mtSecrets.length,
      matched,
      missingInMikrotik: differences.filter(d => d.type === 'missing_in_mikrotik').length,
      missingInDb: differences.filter(d => d.type === 'missing_in_db').length,
      passwordMismatch: differences.filter(d => d.type === 'password_mismatch').length,
      profileMismatch: differences.filter(d => d.type === 'profile_mismatch').length,
      statusMismatch: differences.filter(d => d.type === 'status_mismatch').length,
    };

    const response: SyncAuditResponse = {
      success: true,
      router: {
        id: router.id,
        name: router.name,
        ipAddress: router.ipAddress || router.nasname,
        authMode: router.authMode || 'local',
      },
      stats,
      differences,
    };

    return syncJson(response);
  } catch {
    return syncJson({ success: false, error: 'Failed sync audit' }, { status: 500 });
  }
}

/**
 * POST /api/pppoe/users/sync-audit
 * Fix mismatches by syncing DB data → MikroTik.
 * Body: { routerId, fixes: [{ username, action }] }
 * Actions: 'create_secret' | 'update_password' | 'update_profile' | 'update_status' | 'delete_secret'
 */
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const body = await request.json();
    const { routerId, fixes } = body as {
      routerId: string;
      fixes: Array<{ username: string; action: string }>;
      dryRun?: boolean;
    };
    const dryRun = (body as { dryRun?: boolean }).dryRun === true;

    if (typeof routerId !== 'string' || !routerId.trim()) {
      return syncJson({ success: false, error: 'Router ID is required' }, { status: 400 });
    }

    const actions = ['create_secret', 'update_password', 'update_profile', 'update_status', 'delete_secret', 'full_sync'];
    if (!Array.isArray(fixes) || !fixes.length || fixes.some(fix =>
      typeof fix?.username !== 'string' || !fix.username.trim() || !actions.includes(fix.action))) {
      return syncJson({ success: false, error: 'Fixes array is required' }, { status: 400 });
    }

    const scope = await resolveSessionOperatorScope(authCheck.session);
    if (!canAccessRouter(scope, routerId)) return syncForbidden();
    const filter = buildPppoeScopeWhere(scope, routerId);
    if (!filter.allowed) return syncForbidden();
    if (scope.allowedAreaId && fixes.some(fix => fix.action === 'delete_secret')) return syncForbidden();
    const router = await syncRouter(scope, routerId);
    if (!router) {
      return syncJson({ success: false, error: 'Router unavailable' }, { status: 404 });
    }

    const results: Array<{ username: string; action: string; success: boolean; message: string }> = [];

    for (const fix of fixes) {
      try {
        if (fix.action === 'delete_secret') {
          // An orphan cannot satisfy the central local-account ownership guard.
          results.push({ username: fix.username, action: fix.action, success: false, message: 'تعذر إثبات ملكية الحساب للحذف' });
          continue;
        }

        const user = await prisma.pppoeUser.findFirst({
          where: { ...filter.where, routerId, username: fix.username },
          select: {
            id: true, updatedAt: true, username: true, password: !dryRun && fix.action !== 'update_profile', status: true,
            profileId: true, routerId: true, areaId: true,
          },
        });
        if (!user || user.routerId !== routerId || user.username !== fix.username || !canAccessPppoeRecord(scope, user)) {
          results.push({ username: fix.username, action: fix.action, success: false, message: 'User unavailable' });
          continue;
        }
        if (dryRun) {
          results.push({ username: fix.username, action: fix.action, success: true, message: 'فحص تجريبي: لم يتم إجراء أي تعديل' });
          continue;
        }

        const mtProfile = user.profileId && fix.action !== 'update_password' ? await getMikrotikProfileName(user.profileId) : null;
        const isIsolated = user.status === 'isolated' || user.status === 'blocked' || user.status === 'stop';

        const account = {
          username: user.username,
          expected: { id: user.id, updatedAt: user.updatedAt, host: router.ipAddress || router.nasname, port: router.port },
        };
        const profile = mtProfile || undefined;
        const result = fix.action === 'update_password'
          ? await managePppSecret(routerId, 'update', { ...account, password: user.password })
          : fix.action === 'update_profile'
            ? await managePppSecret(routerId, 'update', { ...account, profile })
            : fix.action === 'update_status'
              ? await managePppSecret(routerId, isIsolated ? 'disable' : 'enable', { ...account, password: user.password, profile })
              : await managePppSecret(routerId, 'create', { ...account, password: user.password, profile, disabled: isIsolated });
        results.push({
          username: fix.username, action: fix.action, success: result.success,
          message: result.success ? 'تمت المزامنة' : 'تعذرت المزامنة',
        });
      } catch {
        results.push({ username: fix.username, action: fix.action, success: false, message: 'تعذرت المزامنة' });
      }
    }

    const successCount = results.filter(r => r.success).length;
    const failedCount = results.filter(r => !r.success).length;

    return syncJson({
      success: true,
      message: `اكتملت المزامنة. ناجح: ${successCount}, فشل: ${failedCount}`,
      results,
      stats: { success: successCount, failed: failedCount, total: results.length },
    });
  } catch {
    return syncJson({ success: false, error: 'Failed to fix sync' }, { status: 500 });
  }
}
