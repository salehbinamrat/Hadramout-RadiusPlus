import { agentSessionPage } from '@/server/services/radius/agent-session-page';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requireAgentAuth } from '@/server/middleware/agent-auth';

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, exp)).toFixed(2)} ${units[exp]}`;
}

function formatDuration(seconds: number): string {
  if (!seconds) return '0s';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export async function GET(request: NextRequest) {
  try {
    const auth=await requireAgentAuth(request);
    if (!auth.authorized) return auth.response;
    const agentId=auth.agentId;
    if (!agentId) return NextResponse.json({error:'غير مصرح.'},{status:403});
    const query=request.nextUrl.searchParams;
    const page=Math.min(100000,Math.max(1,Number.parseInt(query.get('page')||'1',10)||1));
    const limit=Math.min(1000,Math.max(1,Number.parseInt(query.get('limit')||'1000',10)||1000));
    const rows=await agentSessionPage(prisma,agentId,page,limit);
    const sessions=rows.slice(0,limit).map(session=>{
      const uploadBytes=Number(session.acctinputoctets??0);
      const downloadBytes=Number(session.acctoutputoctets??0);
      const duration=session.acctsessiontime??(session.acctstarttime?Math.max(0,Math.floor((Date.now()-session.acctstarttime.getTime())/1000)):0);
      const effectiveStartTime=session.acctstarttime?.toISOString()??null;
      return {
        id: session.radacctid.toString(),
        username: session.username,
        nasIpAddress: session.nasipaddress,
        nasPortId: session.nasportid,
        framedIpAddress: session.framedipaddress,
        callingStationId: session.callingstationid,
        calledStationId: session.calledstationid,
        acctSessionId: session.acctsessionid,
        acctStartTime: effectiveStartTime,
        acctInputOctets: uploadBytes,
        acctOutputOctets: downloadBytes,
        acctSessionTime: duration,
        durationFormatted: formatDuration(duration),
        uploadFormatted: formatBytes(uploadBytes),
        downloadFormatted: formatBytes(downloadBytes),
        expiresAt:session.expiresAt?.toISOString()??null,profileName:session.profileName,routerName:session.routerName,
      };
    });
    return NextResponse.json({sessions,page,limit,hasMore:rows.length>limit});
  } catch {
    return NextResponse.json({error:'تعذر تحميل جلسات الوكيل.'},{status:500});
  }
}
