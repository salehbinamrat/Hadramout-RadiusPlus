import { NextRequest, NextResponse } from 'next/server';
import { onlineRouterSelect, subscriberNasAddresses } from '@/server/services/radius/access-policy';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';

const privateActivity = { headers: { 'Cache-Control': 'private, no-store' } };

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { id } = await params;
    const { searchParams } = request.nextUrl;
    const type = searchParams.get('type') || 'sessions';
    const limit = Math.max(1, Math.min(500, parseInt(searchParams.get('limit') || '20') || 20));
    const operator = await resolveSessionOperatorScope(authCheck.session);
    const scope = buildPppoeScopeWhere(operator);
    if (!scope.allowed) return NextResponse.json({ error: 'لا يمكن عرض هذا المشترك.' }, { ...privateActivity, status: 403 });
    const user = await prisma.pppoeUser.findFirst({
      where: { id, AND: [scope.where] },
      select: {
        username: true,
        router: type === 'sessions' && !operator.isGlobal && { select: onlineRouterSelect },
      },
    });

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'User not found' },
        { ...privateActivity, status: 404 }
      );
    }

    if (type === 'sessions') {
      const addresses = operator.isGlobal ? null : await subscriberNasAddresses(prisma, user.router);
      if (addresses?.length === 0) return NextResponse.json({ success: true, data: [] }, privateActivity);
      const sessions = await prisma.radacct.findMany({
        where: {
          username: user.username,
          ...(addresses && { nasipaddress: { in: addresses } }),
        },
        orderBy: {
          acctstarttime: 'desc',
        },
        take: limit,
        select: {
          radacctid: true,
          acctsessionid: true,
          acctstarttime: true,
          acctstoptime: true,
          acctsessiontime: true,
          acctinputoctets: true,
          acctoutputoctets: true,
          nasipaddress: true,
          acctterminatecause: true,
          callingstationid: true, // MAC address (client)
        },
      });

      // Format sessions
      const formattedSessions = sessions.map((session) => {
        const download = Number(session.acctinputoctets || 0);
        const upload = Number(session.acctoutputoctets || 0);
        const total = download + upload;

        const formatBytes = (bytes: number) => {
          if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
          if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
          if (bytes >= 1024) return `${(bytes / 1024).toFixed(2)} KB`;
          return `${bytes} B`;
        };

        const formatDuration = (seconds: number | null) => {
          if (!seconds) return '-';
          const hours = Math.floor(seconds / 3600);
          const minutes = Math.floor((seconds % 3600) / 60);
          const secs = seconds % 60;
          return `${hours}h ${minutes}m ${secs}s`;
        };

        return {
          id: session.radacctid.toString(),
          sessionId: session.acctsessionid,
          startTime: session.acctstarttime,
          stopTime: session.acctstoptime,
          duration: session.acctsessiontime,
          durationFormatted: formatDuration(session.acctsessiontime),
          download: formatBytes(download),
          upload: formatBytes(upload),
          total: formatBytes(total),
          nasIp: session.nasipaddress,
          terminateCause: session.acctterminatecause,
          macAddress: session.callingstationid || '-',
          isOnline: !session.acctstoptime,
        };
      });

      return NextResponse.json({
        success: true,
        data: formattedSessions,
      }, privateActivity);
    } else if (type === 'auth') {
      // radpostauth has no NAS identifier. A matching username or an adjacent
      // accounting session cannot establish where an authentication occurred.
      if (!operator.isGlobal) {
        return NextResponse.json({
          success: true, data: [], unavailableReason: 'AUTH_NAS_UNVERIFIABLE',
        }, privateActivity);
      }
      const authLogs = await prisma.radpostauth.findMany({
        where: {
          username: user.username,
        },
        orderBy: {
          authdate: 'desc',
        },
        take: limit,
        select: {
          id: true,
          username: true,
          reply: true,
          authdate: true,
        },
      });

      return NextResponse.json({
        success: true,
        data: authLogs.map((log) => ({
          id: log.id,
          username: log.username,
          reply: log.reply,
          authdate: log.authdate,
          success: log.reply === 'Access-Accept',
        })),
      }, privateActivity);
    } else if (type === 'invoices') {
      const permission = await checkPermission(authCheck.userId, 'invoices.view');
      if (!permission.authorized) return permission.response;
      const invoices = await prisma.invoice.findMany({
        where: {
          userId: id,
        },
        orderBy: {
          createdAt: 'desc',
        },
        take: limit,
        select: {
          id: true,
          invoiceNumber: true,
          amount: true,
          status: true,
          dueDate: true,
          paidAt: true,
          createdAt: true,
        },
      });

      return NextResponse.json({
        success: true,
        data: invoices,
      }, privateActivity);
    } else {
      return NextResponse.json(
        { success: false, error: 'Invalid type parameter' },
        { ...privateActivity, status: 400 }
      );
    }
  } catch {
    console.error('User activity fetch failed.');
    return NextResponse.json(
      { success: false, error: 'تعذّر تحميل سجل المشترك.' },
      { ...privateActivity, status: 500 }
    );
  }
}
