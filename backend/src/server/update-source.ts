// Pure policies for the independent Hadramout deployment.
export const HADRAMOUT_REPO = 'salehbinamrat/Hadramout-RadiusPlus';
const https = 'https://github.com/' + HADRAMOUT_REPO;
const ssh = 'git@github.com:' + HADRAMOUT_REPO;
const sshUrl = 'ssh://git@github.com/' + HADRAMOUT_REPO;
const allowedOrigins = new Set([https, https + '.git', ssh, ssh + '.git', sshUrl, sshUrl + '.git']);

export function isHadramoutOrigin(origin: string): boolean {
  return allowedOrigins.has(origin.trim());
}

// An inherited foreign override must fail closed, not silently offer another project's APK.
export function apkGithubBase(override: string | undefined): string | null {
  if (override !== undefined && override.trim() !== '' && override.trim() !== HADRAMOUT_REPO) return null;
  return https + '/releases/download/apk-latest';
}

type Git = (args: string[]) => string;
const remoteRef = 'refs/remotes/origin/main';
const unknownStatus = { remoteCommit: 'unknown', hasUpdate: false, behindCount: 0 };
export function gitUpdateStatus(runGit: Git, localCommit: string) {
  try {
    if (!/^[a-f0-9]{40}$/.test(localCommit)) return unknownStatus;
    if (!isHadramoutOrigin(runGit(['remote', 'get-url', '--all', 'origin']))) return unknownStatus;
    runGit(['fetch', '--quiet', 'origin', 'refs/heads/main:' + remoteRef]);
    const remoteCommit = runGit(['rev-parse', remoteRef]).trim();
    if (!/^[a-f0-9]{40}$/.test(remoteCommit)) return unknownStatus;
    if (localCommit === remoteCommit) return { remoteCommit, hasUpdate: false, behindCount: 0 };
    const count = runGit(['rev-list', '--count', localCommit + '..' + remoteCommit]).trim();
    if (!/^\d+$/.test(count)) return unknownStatus;
    const behindCount = Number(count);
    if (!Number.isSafeInteger(behindCount)) return unknownStatus;
    if (behindCount === 0) return { remoteCommit, hasUpdate: false, behindCount };
    // A diverged local installation must not be offered a destructive reset.
    try {
      runGit(['merge-base', '--is-ancestor', localCommit, remoteCommit]);
    } catch {
      return { remoteCommit, hasUpdate: false, behindCount };
    }
    return { remoteCommit, hasUpdate: true, behindCount };
  } catch {
    return unknownStatus;
  }
}

const supportedAbis = new Set(['armeabi-v7a', 'arm64-v8a', 'x86_64']);
const supportedTargets = new Set(['admin', 'customer', 'agent', 'collector', 'technician']);
type ApkAsset = { name: string; size?: number; versionCode: number };
export function selectApkAsset(manifest: unknown, target: string, abi?: string | null): ApkAsset | null {
  if (!supportedTargets.has(target) || !manifest || typeof manifest !== 'object') return null;
  const files = (manifest as { files?: unknown }).files;
  if (!files || typeof files !== 'object' || Array.isArray(files)) return null;
  const key = abi || 'arm64-v8a';
  if (!supportedAbis.has(key) || !Object.prototype.hasOwnProperty.call(files, key)) return null;
  const value = (files as Record<string, unknown>)[key];
  if (!value || typeof value !== 'object') return null;
  const file = value as Partial<ApkAsset>;
  if (file.name !== 'hadramout-' + target + '-' + key + '.apk' && file.name !== 'salfanet-' + target + '-' + key + '.apk') return null;
  if (typeof file.versionCode !== 'number' || !Number.isSafeInteger(file.versionCode) || file.versionCode <= 0) return null;
  if (file.size !== undefined && (!Number.isSafeInteger(file.size) || file.size <= 0)) return null;
  return { name: file.name, versionCode: file.versionCode, size: file.size };
}
