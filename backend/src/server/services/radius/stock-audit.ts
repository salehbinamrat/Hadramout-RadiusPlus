import type { PrismaClient, Prisma } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { hotspotRateReply, hotspotVoucherGroup } from '../../../lib/hotspot-speed.ts';
import { normalizeVoucherCreationMode } from '../../../lib/voucher-creation-mode.ts';
import { canAccessRouter, type OperatorScope } from '../../auth/tenant-scope.ts';

export class StockConflict extends Error {}
type Request = { routerId: string | null; after: string; action: 'preview' | 'repair'; snapshot?: string };
const seconds = { MINUTES: 60, HOURS: 3600, DAYS: 86400, MONTHS: 2592000 };
const PAGE = 100;
const byId = { id: 'asc' as const };

// Add missing canonical rules only. Never delete/override a rejection, a shared
// group, a NAS-specific rule or a manually edited credential.
export async function auditStock(db: PrismaClient, scope: OperatorScope, req: Request) {
  const { routerId, after, action, snapshot } = req;
  if (!canAccessRouter(scope, routerId) || !scope.userId) throw new StockConflict('الشبكة غير مصرح بها.');
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('Missing review signing key');
  return db.$transaction(
    async (tx) => {
      if (
        routerId &&
        !(await tx.router.findFirst({
          where: { id: routerId, isActive: true, authMode: 'radius' },
          select: { id: true },
        }))
      )
        throw new StockConflict('اختر راوتر RADIUS نشطًا.');
      const rows = await tx.hotspotVoucher.findMany({
        where: { routerId, id: { gt: after }, status: { in: ['WAITING', 'ACTIVE', 'SOLD'] } },
        select: {
          id: true,
          code: true,
          updatedAt: true,
          profileId: true,
          status: true,
          pausedAt: true,
          cancelledAt: true,
          expiresAt: true,
          password: true,
          voucherType: true,
          profile: {
            select: {
              name: true,
              isActive: true,
              updatedAt: true,
              validityValue: true,
              validityUnit: true,
              groupProfile: true,
              speed: true,
            },
          },
        },
        take: PAGE + 1,
        orderBy: byId,
      });
      const page = rows.slice(0, PAGE);
      const names = page.map((v) => v.code);
      const groups = page.map((v) => hotspotVoucherGroup(v.profile.name, v.code));
      const username = { in: names },
        groupname = { in: groups };
      const [checks, members, replies, custom, overrides, subscribers] = await Promise.all([
        tx.radcheck.findMany({ where: { username }, orderBy: byId, take: 501 }),
        tx.radusergroup.findMany({ where: { OR: [{ username }, { groupname }] }, orderBy: byId, take: 501 }),
        tx.radgroupreply.findMany({ where: { groupname }, orderBy: byId, take: 501 }),
        tx.radgroupcheck.findMany({ where: { groupname }, select: { groupname: true }, take: 501 }),
        tx.radreply.findMany({ where: { username }, select: { username: true }, take: 501 }),
        tx.pppoeUser.findMany({ where: { username }, select: { username: true }, take: 501 }),
      ]);
      if ([checks, members, replies, custom, overrides, subscribers].some((r) => r.length > 500))
        throw new StockConflict('قواعد متضاربة كثيرة في هذه الصفحة. تلزم مراجعة يدوية.');
      const addChecks: Prisma.radcheckCreateManyInput[] = [];
      const addGroups: Prisma.radusergroupCreateManyInput[] = [];
      const addReplies: Prisma.radgroupreplyCreateManyInput[] = [];
      const conflicts: string[] = [];
      const repairable: string[] = [];
      const differences: { row: number; profile: string; reason: string; canRepair: boolean }[] = [];
      const same = (a: string, b: string) => a.trimEnd().toLowerCase() === b.toLowerCase();
      for (const [i, v] of page.entries()) {
        const mode = normalizeVoucherCreationMode(v.voucherType),
          p = v.profile,
          code = v.code,
          group = groups[i];
        const duration = p.validityValue * seconds[p.validityUnit];
        const timeout = v.expiresAt ? Math.floor((v.expiresAt.getTime() - Date.now()) / 1000) : duration;
        const check = {
          username: code,
          op: ':=',
          attribute: mode === 'username_only' ? 'Auth-Type' : 'Cleartext-Password',
          value: mode === 'username_only' ? 'Accept' : mode === 'different' ? v.password || '' : code,
        };
        const expected = [
          { groupname: group, attribute: 'Mikrotik-Group', op: ':=', value: p.groupProfile || 'HADRAMOUT' },
          ...hotspotRateReply(group, p.speed),
          { groupname: group, attribute: 'Session-Timeout', op: ':=', value: String(timeout) },
        ];
        const creds = checks.filter((r) => same(r.username, code));
        const membership = members.filter((r) => same(r.username, code) || same(r.groupname, group));
        const rules = replies.filter((r) => same(r.groupname, group));
        const clash =
          !mode ||
          v.pausedAt ||
          v.cancelledAt ||
          !p.isActive ||
          !code ||
          group.length > 64 ||
          !(timeout > 0) ||
          (mode === 'different' && (!v.password || v.password === code)) ||
          (mode === 'same' && v.password && v.password !== code) ||
          (mode === 'username_only' && v.password) ||
          custom.some((r) => same(r.groupname, group)) ||
          [...overrides, ...subscribers].some((r) => same(r.username, code)) ||
          creds.length > 1 ||
          creds.some(
            (r) =>
              r.username !== code ||
              r.nas_identifier !== null ||
              r.attribute !== check.attribute ||
              r.op !== check.op ||
              r.value !== check.value,
          ) ||
          membership.length > 1 ||
          membership.some(
            (r) =>
              r.username !== code || r.groupname !== group || r.nas_identifier !== null || r.priority !== 1,
          ) ||
          new Set(rules.map((r) => r.attribute)).size !== rules.length ||
          rules.some(
            (r) =>
              r.groupname !== group ||
              r.op !== ':=' ||
              !expected.some(
                (e) =>
                  e.attribute === r.attribute &&
                  (v.expiresAt && e.attribute === 'Session-Timeout'
                    ? /^[1-9]\d*$/.test(r.value) && Number(r.value) <= duration
                    : e.value === r.value),
              ),
          );
        const entry = { row: i + 1, profile: p.name };
        if (clash) {
          const reason =
            v.pausedAt || v.cancelledAt || !p.isActive || !(timeout > 0)
              ? 'الكرت أو الباقة خارج الخدمة'
              : creds.some((c) => c.attribute === 'Auth-Type' && c.value === 'Reject')
                ? 'قاعدة منع صريحة'
                : !mode || !code || group.length > 64
                  ? 'بيانات الكرت أو المجموعة غير صالحة'
                  : 'قواعد مخصصة أو متعارضة. راجع بيانات الدخول والمجموعة';
          differences.push({ ...entry, reason, canRepair: false });
          conflicts.push(v.id);
          continue;
        }
        const missing = expected.filter((e) => !rules.some((r) => r.attribute === e.attribute));
        if (!creds.length || !membership.length || missing.length) {
          repairable.push(v.id);
          const reason = [
            !creds.length && 'قاعدة التحقق',
            !membership.length && 'عضوية الباقة',
            ...missing.map((r) => r.attribute),
          ]
            .filter(Boolean)
            .join('، ');
          differences.push({ ...entry, reason, canRepair: true });
        }
        if (!creds.length) addChecks.push(check);
        if (!membership.length) addGroups.push({ username: code, groupname: group, priority: 1 });
        addReplies.push(...missing);
      }
      const report = {
        scanned: page.length,
        conflicts: conflicts.length,
        repairable: repairable.length,
        healthy: page.length - conflicts.length - repairable.length,
        checks: addChecks.length,
        memberships: addGroups.length,
        replies: addReplies.length,
        next: rows.length > PAGE ? page[PAGE - 1].id : null,
      };
      const digest = createHmac('sha256', secret)
        .update('central-stock-audit-v1')
        .update(
          JSON.stringify([
            scope.userId,
            routerId,
            after,
            page,
            checks,
            members,
            replies,
            repairable,
            conflicts,
            report,
          ]),
        )
        .digest('hex');
      if (action === 'preview') return { ...report, differences, snapshot: digest, repaired: 0 };
      if (
        action !== 'repair' ||
        !snapshot ||
        !/^[a-f0-9]{64}$/.test(snapshot) ||
        !timingSafeEqual(Buffer.from(digest), Buffer.from(snapshot)) ||
        !repairable.length
      )
        throw new StockConflict('تغيّرت بيانات الصفحة أو انتهى الإصلاح. أعد المعاينة.');
      if (
        (addChecks.length &&
          (await tx.radcheck.createMany({ data: addChecks })).count !== addChecks.length) ||
        (addGroups.length &&
          (await tx.radusergroup.createMany({ data: addGroups })).count !== addGroups.length) ||
        (addReplies.length &&
          (await tx.radgroupreply.createMany({ data: addReplies })).count !== addReplies.length)
      )
        throw new StockConflict('أُلغي الإصلاح لعدم اكتمال الكتابة.');
      await tx.activityLog.create({
        data: {
          userId: scope.userId,
          username: scope.username,
          userRole: scope.role,
          action: 'REPAIR_RADIUS_STOCK',
          module: 'hotspot',
          description: 'استكمال قواعد RADIUS المركزية',
          metadata: JSON.stringify({ routerId, ...report }),
          status: 'success',
        },
      });
      return {
        ...report,
        differences: differences.filter((d) => !d.canRepair),
        repaired: repairable.length,
        snapshot: null,
      };
    },
    { isolationLevel: action === 'repair' ? 'Serializable' : 'RepeatableRead', timeout: 12000 },
  );
}
