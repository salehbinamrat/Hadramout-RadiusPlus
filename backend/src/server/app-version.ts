import { existsSync, readFileSync } from 'fs';
import path from 'path';

export interface ReleaseMetadata {
  version: string;
  releaseTag: string;
  commitSha: string | null;
  buildDate: string | null;
  packageSha256: string | null;
}

/** Nearest folder at or above `from` that holds pnpm-workspace.yaml. */
function findWorkspaceRoot(from: string): string | null {
  let dir = path.resolve(from);
  for (;;) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Root of the installed app (the folder holding pnpm-workspace.yaml).
 * The standalone server changes cwd to its build folder inside the app, so
 * the root is found by walking up from there. The legacy
 * /var/www/salfanet-frontend folder comes last: when it was checked first,
 * a leftover copy of an old install there was read instead of the running
 * code and the version never changed.
 */
export function getAppDir(): string {
  const candidates = [
    process.env.SALFANET_APP_DIR,
    findWorkspaceRoot(process.cwd()),
    '/var/www/salfanet-radius',
    '/var/www/salfanet-frontend',
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
  }
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
  }
  return '/var/www/salfanet-radius';
}

function compareSemver(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
  const pb = b.split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

/**
 * Release version, e.g. "24.0.3". A release ZIP install writes a VERSION
 * file; a git install has package.json. The newer of the two wins, so
 * a VERSION file left over from an older ZIP does not pin an updated server.
 */
export function getAppVersion(appDir: string = getAppDir()): string {
  let pkgVersion = '0.0.0';
  try {
    pkgVersion = JSON.parse(readFileSync(path.join(appDir, 'package.json'), 'utf-8')).version || pkgVersion;
  } catch { /* fall through to VERSION */ }

  const versionFile = path.join(appDir, 'VERSION');
  if (!existsSync(versionFile)) return pkgVersion;
  const fileVersion = readFileSync(versionFile, 'utf-8').trim().replace(/^v/, '');
  return compareSemver(fileVersion, pkgVersion) > 0 ? fileVersion : pkgVersion;
}

/**
 * Unified release metadata (V23 A08): exposes consistent version, release tag,
 * commit SHA, build date, and package SHA-256 across backend and admin panel.
 */
export function getReleaseMetadata(appDir: string = getAppDir()): ReleaseMetadata {
  const version = getAppVersion(appDir);
  const major = version.split('.')[0] || '0';
  const defaultTag = `V${major}`;

  let meta: Partial<ReleaseMetadata> = {};
  const metaFile = path.join(appDir, 'RELEASE_META.json');
  if (existsSync(metaFile)) {
    try {
      const parsed = JSON.parse(readFileSync(metaFile, 'utf-8')) as Record<string, unknown>;
      meta = {
        releaseTag: typeof parsed.releaseTag === 'string' ? parsed.releaseTag : undefined,
        commitSha: typeof parsed.commitSha === 'string' ? parsed.commitSha : null,
        buildDate: typeof parsed.buildDate === 'string' ? parsed.buildDate : null,
        packageSha256: typeof parsed.packageSha256 === 'string' ? parsed.packageSha256 : null,
      };
    } catch { /* ignore malformed metadata file */ }
  }

  return {
    version,
    releaseTag: process.env.HADRAMOUT_RELEASE_TAG || meta.releaseTag || defaultTag,
    commitSha: process.env.HADRAMOUT_COMMIT_SHA || process.env.GIT_COMMIT_SHA || meta.commitSha || null,
    buildDate: process.env.HADRAMOUT_BUILD_DATE || meta.buildDate || null,
    packageSha256: process.env.HADRAMOUT_PACKAGE_SHA256 || meta.packageSha256 || null,
  };
}
