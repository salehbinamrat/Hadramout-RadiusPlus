import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { execSync } from 'child_process';
import { getAppDir, getAppVersion, getReleaseMetadata } from '@/server/app-version';
import { readApprovedUpdate, readServerUpdateStatus } from '@/server/server-update';
import { isSuperAdmin } from '@/server/auth/permissions';

export const dynamic = 'force-dynamic';

function git(cmd: string, appDir: string): string {
  try {
    return execSync(cmd, { cwd: appDir, timeout: 5000, stdio: 'pipe' }).toString().trim();
  } catch {
    return 'unknown';
  }
}

export async function GET() {
  const authCheck = await requirePermission('settings.view');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;
  if (session.user.role !== 'SUPER_ADMIN' || !(await isSuperAdmin(authCheck.userId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const appDir = getAppDir();

  const appVersion = getAppVersion(appDir);
  const releaseMeta = getReleaseMetadata(appDir);

  const localCommit  = git('git rev-parse HEAD', appDir);
  const shortCommit  = localCommit !== 'unknown' ? localCommit.slice(0, 7) : 'unknown';
  const commitDate   = git('git log -1 --format="%ci"', appDir);
  const commitMsg    = git('git log -1 --format="%s"', appDir);
  const gitBranch    = git('git rev-parse --abbrev-ref HEAD', appDir);
  const totalCommits = git('git rev-list --count HEAD', appDir);

  // Auto-version: package.json version + commit count as build suffix
  // e.g. "2.35.0" + 1500 total commits => "2.35.0+1500"
  const autoVersion = totalCommits !== 'unknown'
    ? `${appVersion}+${totalCommits}`
    : appVersion;

  const update = await readApprovedUpdate();
  const status = readServerUpdateStatus();
  const { remoteCommit, hasUpdate, behindCount } = update;
  const updateRunning = status.phase === 'running';
  const logExists = status.phase !== 'idle';

  return NextResponse.json({
    version:       autoVersion,
    baseVersion:   appVersion,
    releaseTag:    releaseMeta.releaseTag,
    release:       releaseMeta,
    commit:        shortCommit,
    commitFull:    localCommit,
    commitDate,
    commitMessage: commitMsg,
    gitBranch,
    totalCommits:  totalCommits !== 'unknown' ? parseInt(totalCommits) : 0,
    behindCount,
    remoteCommit:  remoteCommit !== 'unknown' ? remoteCommit.slice(0, 7) : 'unknown',
    hasUpdate,
    remoteCommitFull: remoteCommit,
    updateReady: update.ready,
    updateReason: update.reason,
    updateRunning,
    logExists,
    nodeVersion:   process.version,
    platform:      process.platform,
    uptime:        Math.floor(process.uptime()),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
