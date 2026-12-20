import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { applyPostpaidIsolirMode, isIsolirMode, syncDueDateIsolir } from '@/server/services/billing/postpaid-isolir.service';
import { managePppSecret } from '@/server/services/mikrotik/ppp-secret.service';
import { BulkScopeError, preparePppoeBulk, validBulkIds } from '@/server/services/pppoe-bulk-scope';

/**
 * PUT /api/pppoe/users/bulk-update
 * Bulk update editable fields for multiple PPPoE users at once.
 *
 * Supported fields (all optional — only provided fields are updated):
 *   - routerId       (string | null)  : change NAS/router assignment
 *   - billingDay     (number 1-31)    : change due-date day for POSTPAID
 *   - autoIsolationEnabled (boolean)  : toggle auto-isolation on overdue
 *
 * Body: { userIds: string[], routerId?, billingDay?, autoIsolationEnabled? }
 */
export async function PUT(request: Request) {
  try {
    const authCheck = await requirePermission('customers.edit');
    if (!authCheck.authorized) return authCheck.response;
    const body = await request.json().catch(() => null) ?? {};
    const { userIds, routerId, billingDay, autoIsolationEnabled, postpaidIsolirMode } = body;

    if (!validBulkIds(userIds)) {
      return NextResponse.json(
        { error: 'Missing or invalid userIds' },
        { status: 400 }
      );
    }

    // At least one field must be provided
    const hasRouterChange = routerId !== undefined;
    const hasBillingDayChange = billingDay !== undefined;
    const hasAutoIsolationChange = autoIsolationEnabled !== undefined;

    const hasIsolirModeChange = isIsolirMode(postpaidIsolirMode);

    if (!hasRouterChange && !hasBillingDayChange && !hasAutoIsolationChange && !hasIsolirModeChange) {
      return NextResponse.json(
        { error: 'No fields to update. Provide routerId, billingDay, or autoIsolationEnabled.' },
        { status: 400 }
      );
    }

    if (hasBillingDayChange) {
      const bd = parseInt(String(billingDay), 10);
      if (isNaN(bd) || bd < 1 || bd > 31) {
        return NextResponse.json(
          { error: 'billingDay must be between 1 and 31' },
          { status: 400 }
        );
      }
    }

    if (hasRouterChange && routerId !== null &&
        (typeof routerId !== 'string' || !routerId || routerId.trim() !== routerId ||
          routerId.length > 191 || ['global', 'all'].includes(routerId))) {
      return NextResponse.json({ error: 'Invalid routerId' }, { status: 400 });
    }
    const batch = await preparePppoeBulk(authCheck.session, userIds, { routerId });
    const { users, destination } = batch;

    // Build update data — only include provided fields
    const updateData: Record<string, unknown> = {};
    if (hasRouterChange) {
      updateData.routerId = routerId || null;
    }
    if (hasBillingDayChange) {
      updateData.billingDay = Math.min(Math.max(parseInt(String(billingDay), 10), 1), 28);
    }
    if (hasAutoIsolationChange) {
      updateData.autoIsolationEnabled = !!autoIsolationEnabled;
    }

    await batch.commit(updateData, async tx => {
      if (!hasRouterChange) return;
      for (const user of users) {
        const newRouterId = routerId || null;
        const oldNasIdentifier = user.routerId || null;
        const newNasIdentifier = newRouterId;

        // Only sync if router actually changed
        if (oldNasIdentifier === newNasIdentifier) continue;

        await tx.$executeRaw`
          DELETE FROM radcheck WHERE username = ${user.username} AND nas_identifier <=> ${oldNasIdentifier}
        `;
        await tx.$executeRaw`
          DELETE FROM radusergroup WHERE username = ${user.username} AND nas_identifier <=> ${oldNasIdentifier}
        `;
        await tx.$executeRaw`
          DELETE FROM radreply WHERE username = ${user.username} AND nas_identifier <=> ${oldNasIdentifier}
        `;

        // Re-create RADIUS entries on new NAS (only if user is active or isolated)
        if (user.status === 'active' || user.status === 'isolated') {
          const groupName = user.status === 'isolated' ? 'isolir' : (user.profile?.groupName || null);

          await tx.$executeRaw`
            INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
            VALUES (${user.username}, 'Cleartext-Password', ':=', ${user.password}, ${newNasIdentifier})
            ON DUPLICATE KEY UPDATE value = ${user.password}
          `;
          if (groupName) {
            await tx.$executeRaw`
              INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
              VALUES (${user.username}, ${groupName}, 1, ${newNasIdentifier})
            `;
          }
          if (user.ipAddress) {
            await tx.$executeRaw`
              INSERT INTO radreply (username, attribute, op, value, nas_identifier)
              VALUES (${user.username}, 'Framed-IP-Address', ':=', ${user.ipAddress}, ${newNasIdentifier})
              ON DUPLICATE KEY UPDATE value = ${user.ipAddress}
            `;
          }
        }
      }
    });
    if (hasIsolirModeChange) await applyPostpaidIsolirMode(postpaidIsolirMode, batch.where);
    if (hasBillingDayChange) await syncDueDateIsolir(batch.where);

    if (hasRouterChange) {
      for (const user of users) {
        const newRouterId = destination?.id ?? null;
        if (user.routerId === newRouterId) continue;
        // Manage PPP secret on old router (disable) and new router (enable)
        const connType = user.connectionType || 'PPPOE';
        if (connType === 'HOTSPOT') {
          // Disable on old router
          if (user.router?.authMode === 'local') {
            try {
              const { manageHotspotUser } = await import('@/server/services/mikrotik/arp-hotspot.service');
              await manageHotspotUser(user.router.id, 'update', {
                username: user.username,
                password: user.password,
                disabled: true,
                comment: `Salfanet-${user.id.slice(0, 8)}`,
              });
            } catch {
              console.error('[PPPoE bulk] Device operation failed');
            }
          }
          // Enable on new router
          if (newRouterId && destination?.authMode === 'local') {
            try {
              const { manageHotspotUser } = await import('@/server/services/mikrotik/arp-hotspot.service');
              await manageHotspotUser(newRouterId, 'update', {
                username: user.username,
                password: user.password,
                disabled: user.status === 'blocked' || user.status === 'stop',
                comment: `Salfanet-${user.id.slice(0, 8)}`,
              });
            } catch {
              console.error('[PPPoE bulk] Device operation failed');
            }
          }
        } else {
          // PPPoE secret
          // Disable on old router
          if (user.router?.id && user.router.authMode === 'local') {
            try {
              await managePppSecret(user.router.id, 'disable', {
                username: user.username,
                password: user.password,
                comment: `Salfanet-${user.id.slice(0, 8)}`,
              });
            } catch {
              console.error('[PPPoE bulk] Device operation failed');
            }
          }
          // Enable on new router
          if (newRouterId && destination?.authMode === 'local') {
            try {
              const profile = user.status === 'isolated' ? 'isolir' : (user.profile?.groupName || undefined);
              const action = user.status === 'blocked' || user.status === 'stop' ? 'disable' : 'enable';
              await managePppSecret(newRouterId, action, {
                username: user.username,
                password: user.password,
                profile,
                comment: `Salfanet-${user.id.slice(0, 8)}`,
              });
            } catch {
              console.error('[PPPoE bulk] Device operation failed');
            }
          }
        }
      }

      try {
        await batch.disconnect();
      } catch {
        console.error('[PPPoE bulk] Device operation failed');
      }
    }

    const updatedFields: string[] = [];
    if (hasRouterChange) updatedFields.push('routerId');
    if (hasBillingDayChange) updatedFields.push('billingDay');
    if (hasIsolirModeChange) updatedFields.push('postpaidIsolirMode');
    if (hasAutoIsolationChange) updatedFields.push('autoIsolationEnabled');

    return NextResponse.json({
      success: true,
      updated: users.length,
      fields: updatedFields,
    });
  } catch (error) {
    if (error instanceof BulkScopeError) {
      return NextResponse.json({ error: 'Subscriber selection unavailable' }, { status: error.status });
    }
    console.error('[PPPoE bulk] Update failed');
    return NextResponse.json(
      { error: 'Failed to update users' },
      { status: 500 }
    );
  }
}
