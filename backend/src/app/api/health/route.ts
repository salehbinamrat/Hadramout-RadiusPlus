import { NextResponse } from 'next/server';
import { getReleaseMetadata } from '@/server/app-version';
import { prisma } from '@/server/db/client';

export const dynamic = 'force-dynamic';
export async function GET() {
  let dbReady=false;
  try { await prisma.$queryRaw`SELECT 1`; dbReady=true; } catch { /* no raw database details */ }
  const release = getReleaseMetadata();
  return NextResponse.json({ name:'Hadramout Radius API',version:release.version,releaseTag:release.releaseTag,status:dbReady?'ok':'unavailable',dbReady,
    commit:process.env.NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT || release.commitSha || 'unknown',timestamp:new Date().toISOString(),uptimeSeconds:Math.round(process.uptime()) },
    {status:dbReady?200:503,headers:{'Cache-Control':'no-store'}});
}
