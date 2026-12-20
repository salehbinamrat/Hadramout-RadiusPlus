import { NextResponse } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, canAccessRouter } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { onlineRouterSelect, subscriberRouterEvidence } from '@/server/services/radius/access-policy';
import { sendDisconnectRequest } from '@/server/services/radius/coa.service';
import { disconnectSessions } from '@/server/services/radius/verified-disconnect';
import { logActivity } from '@/server/services/activity-log.service';
import { requirePermission } from '@/server/middleware/api-auth';
import { managePppSecret, shouldManagePppSecretForSuspend, kickPppoeSession } from '@/server/services/mikrotik/ppp-secret.service';

export async function PUT(request: Request) {
  try {
    const authCheck = await requirePermission('customers.edit');
    if (!authCheck.authorized) return authCheck.response;
    const session = authCheck.session;

    const { userId, status, expectedStatus } = await request.json();

    if (typeof userId !== 'string' || !userId || !status || (expectedStatus !== undefined && expectedStatus !== 'stop')) {
      return NextResponse.json(
        { error: 'Missing userId or status' },
        { status: 400 }
      );
    }

    if (!['active', 'isolated', 'blocked', 'stop'].includes(status)) {
      return NextResponse.json(
        { error: 'Invalid status. Must be: active, isolated, blocked, or stop' },
        { status: 400 }
      );
    }

    const operator = await resolveSessionOperatorScope(session);
    const scope = buildPppoeScopeWhere(operator);
    if (!scope.allowed) return NextResponse.json({ error: 'لا يمكنك تعديل هذا المشترك.' }, { status: 403 });
    const currentUser = await prisma.pppoeUser.findFirst({
      where: { id: userId, ...scope.where },
      select: { 
        id: true, 
        username: true, 
        name: true, 
        status: true, approvalStatus: true, areaId: true, routerId: true,
        createdAt: true, updatedAt: true,
        password: true,
        ipAddress: true,
        connectionType: true,
        profile: { select: { groupName: true } },
        router: { select: onlineRouterSelect },
      },
    });

    if (!currentUser || currentUser.id !== userId || !canAccessPppoeRecord(operator, currentUser)) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }

    if (currentUser.approvalStatus !== null && currentUser.approvalStatus !== 'approved') {
      return NextResponse.json({ error: 'لا يمكن تغيير حالة هذا التسجيل.' }, { status: 409 });
    }
    if (currentUser.routerId !== null) {
      const router = currentUser.router;
      if (!router || router.id !== currentUser.routerId || !canAccessRouter(operator, router.id) ||
          !(await subscriberRouterEvidence(prisma, [router])).get(router.id)?.liveHost) {
        return NextResponse.json({ error: 'لا يمكنك تعديل هذا المشترك.' }, { status: 403 });
      }
    }
    const oldStatus = currentUser.status;
    if (expectedStatus && oldStatus !== expectedStatus) {
      return NextResponse.json({ error: 'تغيّرت حالة المشترك. حدّث القائمة.' }, { status: 409 });
    }

    // Use current user data for RADIUS operations
    const user = currentUser;
    const nasIdentifier = user.routerId;

    // Update DB status + RADIUS tables in a single transaction (atomic)
    const updatedUser = await prisma.$transaction(async (tx) => {
      const updated = await tx.pppoeUser.update({
        where: { id: userId, ...scope.where, status: oldStatus, updatedAt: user.updatedAt,
          routerId: user.routerId, areaId: user.areaId, approvalStatus: user.approvalStatus },
        data: { status },
        select: { id: true, username: true, status: true, updatedAt: true },
      });

      if (status === 'active') {
        await tx.radcheck.deleteMany({
          where: {
            username: user.username,
            attribute: 'Auth-Type',
            nas_identifier: nasIdentifier,
          },
        });
        // Remove NAS-IP-Address restriction (can prevent login if NAS-IP differs)
        await tx.radcheck.deleteMany({
          where: {
            username: user.username,
            attribute: 'NAS-IP-Address',
            nas_identifier: nasIdentifier,
          },
        });
        await tx.radreply.deleteMany({
          where: {
            username: user.username,
            attribute: 'Reply-Message',
            nas_identifier: nasIdentifier,
          },
        });

        // Restore to original profile
        // 1. Ensure password in radcheck
        await tx.$executeRaw`
          INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
          VALUES (${user.username}, 'Cleartext-Password', ':=', ${user.password}, ${nasIdentifier})
          ON DUPLICATE KEY UPDATE value = ${user.password}
        `;

        // 3. Restore to original group
        await tx.$executeRaw`
          DELETE FROM radusergroup WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
        `;
        if (user.profile) {
          await tx.$executeRaw`
            INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
            VALUES (${user.username}, ${user.profile.groupName}, 1, ${nasIdentifier})
          `;
        }

        // 4. Restore static IP if exists
        if (user.ipAddress) {
          await tx.$executeRaw`
            INSERT INTO radreply (username, attribute, op, value, nas_identifier)
            VALUES (${user.username}, 'Framed-IP-Address', ':=', ${user.ipAddress}, ${nasIdentifier})
            ON DUPLICATE KEY UPDATE value = ${user.ipAddress}
          `;
        }
      } else if (status === 'isolated') {
        // Move to isolir group - MikroTik will apply isolir profile
        // Isolated users MUST still be able to login (to get isolir profile)
        // So we keep Cleartext-Password and just change the group.

        await tx.radcheck.deleteMany({
          where: {
            username: user.username,
            attribute: 'Auth-Type',
            nas_identifier: nasIdentifier,
          },
        });
        await tx.radcheck.deleteMany({
          where: {
            username: user.username,
            attribute: 'NAS-IP-Address',
            nas_identifier: nasIdentifier,
          },
        });
        await tx.radreply.deleteMany({
          where: {
            username: user.username,
            attribute: 'Reply-Message',
            nas_identifier: nasIdentifier,
          },
        });

        // 1. Keep password in radcheck
        await tx.$executeRaw`
          INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
          VALUES (${user.username}, 'Cleartext-Password', ':=', ${user.password}, ${nasIdentifier})
          ON DUPLICATE KEY UPDATE value = ${user.password}
        `;

        // 3. Move to isolir group (this maps to MikroTik profile 'isolir')
        await tx.$executeRaw`
          DELETE FROM radusergroup WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
        `;
        await tx.$executeRaw`
          INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
          VALUES (${user.username}, 'isolir', 1, ${nasIdentifier})
        `;

        // 4. DELETE Framed-IP so user gets IP from MikroTik pool-isolir
        await tx.$executeRaw`
          DELETE FROM radreply WHERE username = ${user.username} AND attribute = 'Framed-IP-Address' AND nas_identifier <=> ${nasIdentifier}
        `;
      } else if (status === 'blocked') {
        // Block: Remove from all RADIUS tables
        await tx.$executeRaw`
          DELETE FROM radcheck WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
        `;
        await tx.$executeRaw`
          DELETE FROM radusergroup WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
        `;
        await tx.$executeRaw`
          DELETE FROM radreply WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
        `;
      } else if (status === 'stop') {
        // Stop subscription: Remove from all RADIUS tables (same as blocked but different intent)
        // User has voluntarily stopped subscription
        await tx.$executeRaw`
          DELETE FROM radcheck WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
        `;
        await tx.$executeRaw`
          DELETE FROM radusergroup WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
        `;
        await tx.$executeRaw`
          DELETE FROM radreply WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
        `;
      }

      return updated;
    });

    // Manage PPP Secret / Hotspot user in MikroTik based on authMode (local only — radius uses radcheck)
    // - active:   enable + restore original profile (PPPoE) / re-enable (Hotspot)
    // - isolated: enable + change profile to 'isolir' (PPPoE) / disable (Hotspot)
    // - blocked:  disable (prevent local fallback auth)
    // - stop:     disable (prevent local fallback auth)
    if (user.routerId && user.router?.id === user.routerId && shouldManagePppSecretForSuspend(user.router.authMode)) {
      const connType = user.connectionType || 'PPPOE';
      if (connType === 'HOTSPOT') {
        const { manageHotspotUser, kickHotspotSession } = await import('@/server/services/mikrotik/arp-hotspot.service');
        const disabled = status === 'blocked' || status === 'stop';
        try {
          await manageHotspotUser(user.router.id, 'update', {
            username: user.username,
            password: user.password,
            disabled,
            comment: `Salfanet-${user.id.slice(0, 8)}`,
          });
        } catch {
          console.error('[Status Change] Device operation failed');
        }

        if (status === 'isolated' || status === 'blocked' || status === 'stop' ||
            (status === 'active' && (oldStatus === 'isolated' || oldStatus === 'blocked' || oldStatus === 'stop'))) {
          try {
            await kickHotspotSession(user.router.id, user.username);
          } catch {
            console.error('[Status Change] Device operation failed');
          }
        }
      } else {
        const action = (status === 'active' || status === 'isolated') ? 'enable' : 'disable';
        const profile = status === 'isolated' ? 'isolir' : (status === 'active' ? (user.profile?.groupName || undefined) : undefined);
        try {
          await managePppSecret(user.router.id, action, {
            username: user.username,
            password: user.password,
            profile,
            comment: `Salfanet-${user.id.slice(0, 8)}`,
          });
        } catch {
          console.error('[Status Change] Device operation failed');
        }

        // Kick active session via MikroTik API (critical for local — CoA doesn't work on local-auth sessions)
        // Also kick when restoring to active — RouterOS retains the old profile on
        // already-authenticated sessions, so the user stays stuck on isolir until
        // the session is kicked and they re-authenticate with the restored profile.
        const wasSuspended = oldStatus === 'isolated' || oldStatus === 'blocked' || oldStatus === 'stop';
        if (status === 'isolated' || status === 'blocked' || status === 'stop' ||
            (status === 'active' && wasSuspended)) {
          try {
            await kickPppoeSession(user.router.id, user.username);
          } catch {
            console.error('[Status Change] Device operation failed');
          }
        }
      }
    }

    // No fallback for an unassigned router, a changed subscriber, or an unconfirmed session.
    const confirmed = user.routerId && user.router?.authMode === 'radius'
      ? await disconnectSessions(user, sendDisconnectRequest, async () => {
          const current = await prisma.pppoeUser.findFirst({
            where: { ...scope.where, id: user.id, username: user.username, routerId: user.routerId,
              areaId: user.areaId, status, approvalStatus: user.approvalStatus, updatedAt: updatedUser.updatedAt },
            select: { username: true },
          });
          return current?.username === user.username;
        }).catch(() => 0)
      : 0;
    const coaResult = { success: confirmed > 0 };

    // Log activity
    await logActivity({
      username: session.user?.email || 'system',
      userRole: session.user?.role || 'unknown',
      action: 'status_change',
      description: `Changed subscriber status from ${oldStatus} to ${status}`,
      module: 'pppoe',
      status: 'success',
      metadata: {
        userId: user.id,
        oldStatus,
        newStatus: status,
      },
      request: request as any,
    }).catch(() => console.warn('[Status Change] Activity log unavailable'));

    // Create notification for status change (only if status actually changed)
    if (oldStatus !== status) {
      try {
        const { NotificationService } = await import('@/server/services/notifications/dispatcher.service');
        
        if (status === 'isolated') {
          await NotificationService.notifyUserIsolated({
            username: user.username,
            name: user.name || undefined,
            reason: 'manual isolation'
          });

          // Tell the customer, per the isolation notification settings.
          const { sendIsolationNotice } = await import('@/server/services/notifications/isolation-notice.service');
          await sendIsolationNotice(user.id);
        } else if (status === 'active' && (oldStatus === 'isolated' || oldStatus === 'blocked')) {
          await NotificationService.notifyUserReactivated({
            username: user.username,
            name: user.name || undefined,
          });
        } else {
          await NotificationService.notifyUserStatusChange({
            username: user.username,
            name: user.name || undefined,
            oldStatus,
            newStatus: status
          });
        }
      } catch {
        console.error('[Status Change] Notification failed');
      }
    }

    return NextResponse.json({
      success: true,
      user: updatedUser,
      coa: coaResult,
    });
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2025') {
      return NextResponse.json({ error: 'تغيّرت بيانات المشترك. حدّث القائمة.' }, { status: 409 });
    }
    console.error('[Status Change] Update failed');
    return NextResponse.json(
      { error: 'Failed to change status' },
      { status: 500 }
    );
  }
}
