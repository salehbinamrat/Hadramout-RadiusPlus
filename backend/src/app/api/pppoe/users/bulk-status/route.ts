import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { BulkScopeError, preparePppoeBulk, validBulkIds } from '@/server/services/pppoe-bulk-scope';
import { managePppSecret, shouldManagePppSecretForSuspend, kickPppoeSession } from '@/server/services/mikrotik/ppp-secret.service';

export async function PUT(request: Request) {
  try {
    const authCheck = await requirePermission('customers.edit');
    if (!authCheck.authorized) return authCheck.response;
    const { userIds, status } = await request.json().catch(() => null) ?? {};

    if (!validBulkIds(userIds)) {
      return NextResponse.json(
        { error: 'Missing or invalid userIds' },
        { status: 400 }
      );
    }

    if (!status || !['active', 'isolated', 'blocked', 'stop'].includes(status)) {
      return NextResponse.json(
        { error: 'Invalid status. Must be: active, isolated, blocked, or stop' },
        { status: 400 }
      );
    }

    const batch = await preparePppoeBulk(authCheck.session, userIds, { status });
    const { users } = batch;
    await batch.commit({ status }, async tx => {
      for (const user of users) {
        const nasIdentifier = user.router?.id || null;
        if (status === 'active') {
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

          await tx.$executeRaw`
            INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
            VALUES (${user.username}, 'Cleartext-Password', ':=', ${user.password}, ${nasIdentifier})
            ON DUPLICATE KEY UPDATE value = ${user.password}
          `;
          await tx.$executeRaw`
            DELETE FROM radusergroup WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
          `;
          if (user.profile) {
            await tx.$executeRaw`
              INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
              VALUES (${user.username}, ${user.profile.groupName}, 1, ${nasIdentifier})
            `;
          }
          if (user.ipAddress) {
            await tx.$executeRaw`
              INSERT INTO radreply (username, attribute, op, value, nas_identifier)
              VALUES (${user.username}, 'Framed-IP-Address', ':=', ${user.ipAddress}, ${nasIdentifier})
              ON DUPLICATE KEY UPDATE value = ${user.ipAddress}
            `;
          }
        } else if (status === 'isolated') {
          // Isolated users MUST still be able to login (to get isolir profile)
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

          await tx.$executeRaw`
            INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
            VALUES (${user.username}, 'Cleartext-Password', ':=', ${user.password}, ${nasIdentifier})
            ON DUPLICATE KEY UPDATE value = ${user.password}
          `;
          await tx.$executeRaw`
            DELETE FROM radusergroup WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
          `;
          await tx.$executeRaw`
            INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
            VALUES (${user.username}, 'isolir', 1, ${nasIdentifier})
          `;
          await tx.$executeRaw`
            DELETE FROM radreply WHERE username = ${user.username} AND attribute = 'Framed-IP-Address' AND nas_identifier <=> ${nasIdentifier}
          `;
        } else {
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
      }
    });

    for (const user of users) {
      // Manage PPP secret / hotspot user for local routers
      // - active:   enable + restore original profile (PPPoE) / re-enable (Hotspot)
      // - isolated: enable + change profile to 'isolir' (PPPoE) / disable (Hotspot)
      // - blocked/stop: disable + kick
      if (user.router?.id && shouldManagePppSecretForSuspend(user.router.authMode)) {
        const connType = user.connectionType || 'PPPOE';
        if (connType === 'HOTSPOT') {
          const { manageHotspotUser, kickHotspotSession } = await import('@/server/services/mikrotik/arp-hotspot.service');
          const disabled = status === 'blocked' || status === 'stop' || status === 'isolated';
          try {
            await manageHotspotUser(user.router.id, 'update', {
              username: user.username,
              password: user.password,
              disabled,
              comment: `Salfanet-${user.id.slice(0, 8)}`,
            });
          } catch {
            console.error('[PPPoE bulk] Device operation failed');
          }

          if (status === 'isolated' || status === 'blocked' || status === 'stop' ||
              (status === 'active' && (user.status === 'isolated' || user.status === 'blocked' || user.status === 'stop'))) {
            try {
              await kickHotspotSession(user.router.id, user.username);
            } catch {
              console.error('[PPPoE bulk] Device operation failed');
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
            console.error('[PPPoE bulk] Device operation failed');
          }

          // Kick active session via MikroTik API
          // Also kick when restoring to active — RouterOS retains the old profile
          // on already-authenticated sessions, so without a kick the user stays
          // stuck on the isolir profile even after the secret is restored.
          if (status === 'isolated' || status === 'blocked' || status === 'stop' ||
              (status === 'active' && (user.status === 'isolated' || user.status === 'blocked' || user.status === 'stop'))) {
            try {
              await kickPppoeSession(user.router.id, user.username);
            } catch {
              console.error('[PPPoE bulk] Device operation failed');
            }
          }
        }
      }
    }

    const coaResult = await batch.disconnect();

    return NextResponse.json({
      success: true,
      updated: users.length,
      status,
      coa: coaResult,
    });
  } catch (error) {
    if (error instanceof BulkScopeError) {
      return NextResponse.json({ error: 'Subscriber selection unavailable' }, { status: error.status });
    }
    console.error('[PPPoE bulk] Update failed');
    return NextResponse.json(
      { error: 'Failed to update status' },
      { status: 500 }
    );
  }
}
