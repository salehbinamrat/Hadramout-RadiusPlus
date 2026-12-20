import 'server-only';
import { createHash } from 'crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { getAppDir } from '@/server/app-version';
import { apkGithubBase, selectApkAsset } from '@/server/update-source';
import { readApkMeta, type ApkMeta } from '@/server/services/apk-meta';

/**
 * The Android apps customers and staff download from the login pages.
 * nginx serves them from frontend/public/downloads (location /downloads/).
 */
export const APK_RELEASES = {
  customer: { file: 'hadramout-customer.apk', label: 'تطبيق المشتركين' },
  admin: { file: 'hadramout-admin.apk', label: 'تطبيق الإدارة' },
  collector: { file: 'hadramout-collector.apk', label: 'تطبيق المحصّلين' },
  agent: { file: 'hadramout-agent.apk', label: 'تطبيق الوكلاء' },
  technician: { file: 'hadramout-technician.apk', label: 'تطبيق الفنيين' },
} as const;
export type ApkTarget = keyof typeof APK_RELEASES;

export const APK_MAX_BYTES = 50 * 1024 * 1024; // under the strictest nginx client_max_body_size

// Upload records live with the server's other APK data, not in the public
// downloads folder, where anyone could read them.
const DATA_DIR = process.env.SALFANET_APK_DIR || '/var/data/salfanet/apk';
const MANIFEST_PATH = join(DATA_DIR, 'releases.json');

interface ManifestEntry {
  sha256: string;
  size: number;
  uploadedAt: string;
  uploadedBy?: string;
  note?: string;
  /** Installed versions below this one must update before the app can be used. */
  minVersionCode?: number;
}

export interface ApkReleaseInfo {
  target: ApkTarget;
  label: string;
  available: boolean;
  size?: number;
  updatedAt?: string;
  /** Short content id, used as ?v= on download links so Cloudflare serves each new file. */
  version?: string;
  uploadedBy?: string;
  note?: string;
  url?: string;
  packageName?: string;
  versionCode?: number;
  versionName?: string;
  signerSha256?: string;
  minVersionCode?: number;
}

// Reading the APK means loading the whole file; keep the result until the file changes.
const metaCache = new Map<string, ApkMeta | null>();
function cachedMeta(path: string, size: number, mtimeMs: number): ApkMeta | null {
  const key = `${path}:${size}:${mtimeMs}`;
  if (!metaCache.has(key)) {
    for (const k of metaCache.keys()) if (k.startsWith(`${path}:`)) metaCache.delete(k);
    metaCache.set(key, readApkMeta(readFileSync(path)));
  }
  return metaCache.get(key) ?? null;
}

export function downloadsDir(): string {
  return join(getAppDir(), 'frontend', 'public', 'downloads');
}

function readManifest(): Record<string, ManifestEntry> {
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8'));
  } catch {
    return {};
  }
}

// Until the first new upload, keep serving and validating the already installed release.
function installedApkFile(target: ApkTarget): string {
  const { file } = APK_RELEASES[target];
  return existsSync(join(downloadsDir(), file)) ? file : `salfanet-${target}.apk`;
}

export function apkReleaseInfo(target: ApkTarget): ApkReleaseInfo {
  const { label } = APK_RELEASES[target];
  const file = installedApkFile(target);
  const path = join(downloadsDir(), file);
  if (!existsSync(path)) return { target, label, available: false };
  const st = statSync(path);
  const entry = readManifest()[target];
  // A file copied in by hand (scp) has no manifest entry, or a stale one;
  // then size + modification time identify the file.
  const fromManifest = entry && entry.size === st.size;
  const meta = cachedMeta(path, st.size, st.mtimeMs);
  const version = fromManifest
    ? entry.sha256.slice(0, 12)
    : createHash('sha256').update(`${st.size}:${st.mtimeMs}`).digest('hex').slice(0, 12);
  return {
    target,
    label,
    available: true,
    size: st.size,
    updatedAt: fromManifest ? entry.uploadedAt : st.mtime.toISOString(),
    version,
    uploadedBy: fromManifest ? entry.uploadedBy : undefined,
    note: fromManifest ? entry.note : undefined,
    url: `/downloads/${file}?v=${version}`,
    packageName: meta?.packageName,
    versionCode: meta?.versionCode,
    versionName: meta?.versionName,
    signerSha256: meta?.signerSha256,
    minVersionCode: fromManifest ? entry.minVersionCode : undefined,
  };
}

/**
 * Why this APK cannot replace the published one, or null when it can.
 * Every check protects phones that update from inside the app: Android
 * refuses an update with another package name, another signing key or a
 * lower version, and the app would keep offering an update it cannot
 * install.
 */
function rejectReason(target: ApkTarget, meta: ApkMeta, sha256: string): string | null {
  const { label } = APK_RELEASES[target];
  for (const other of Object.keys(APK_RELEASES) as ApkTarget[]) {
    if (other === target) continue;
    const o = apkReleaseInfo(other);
    if (o.packageName === meta.packageName) return `هذا الملف يخص ${o.label} وليس ${label}.`;
  }
  const cur = apkReleaseInfo(target);
  if (!cur.available || cur.versionCode === undefined) return null;
  if (cur.packageName && cur.packageName !== meta.packageName) {
    return `معرّف حزمة APK (${meta.packageName}) يختلف عن ${label} المثبّت حالياً (${cur.packageName}).`;
  }
  if (cur.signerSha256 && meta.signerSha256 && cur.signerSha256 !== meta.signerSha256) {
    return 'ملف APK موقّع بمفتاح مختلف عن الإصدار السابق، لذا سيرفض الجهاز التحديث. أعد البناء بنفس مفتاح التوقيع (keystore).';
  }
  if (meta.versionCode < cur.versionCode) {
    return `إصدار APK هذا (${meta.versionName ?? meta.versionCode}، بناء ${meta.versionCode}) أقدم من الإصدار الحالي (بناء ${cur.versionCode}).`;
  }
  if (meta.versionCode === cur.versionCode) {
    const curSha = createHash('sha256').update(readFileSync(join(downloadsDir(), installedApkFile(target)))).digest('hex');
    if (curSha !== sha256) {
      return `رقم البناء مطابق للإصدار الحالي (بناء ${cur.versionCode}). قم بزيادة رقم الإصدار في pubspec.yaml وأعد البناء ليتعرف عليه الجهاز كتحديث.`;
    }
  }
  return null;
}

/**
 * Replaces the downloadable APK. Written to a temporary name first and
 * renamed, so a download in progress never gets a half-written file.
 */
export function saveApkRelease(target: ApkTarget, bytes: Buffer, uploadedBy?: string, note?: string, mandatory = false): ApkReleaseInfo {
  // An APK is a ZIP archive: it starts with the local file header PK\x03\x04.
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error('هذا الملف ليس ملف APK صالحاً لنظام أندرويد.');
  }
  if (bytes.length > APK_MAX_BYTES) throw new Error('حجم ملف APK يتجاوز 50 ميجابايت.');
  const meta = readApkMeta(bytes);
  if (!meta) throw new Error('تعذر قراءة محتوى APK (ملف AndroidManifest.xml غير موجود).');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const reason = rejectReason(target, meta, sha256);
  if (reason) throw new Error(reason);
  const previous = readManifest()[target];

  const dir = downloadsDir();
  mkdirSync(dir, { recursive: true });
  const { file } = APK_RELEASES[target];
  const tmp = join(dir, `.${file}.${process.pid}.tmp`);
  writeFileSync(tmp, bytes);
  // Keep previously advertised links usable, without storing a second copy of the APK.
  const legacy = join(dir, `salfanet-${target}.apk`);
  const keepLegacy = existsSync(legacy);
  if (keepLegacy) linkSync(tmp, tmp + '.legacy');
  renameSync(tmp, join(dir, file));
  if (keepLegacy) renameSync(tmp + '.legacy', legacy);

  const manifest = readManifest();
  manifest[target] = {
    sha256,
    size: bytes.length,
    uploadedAt: new Date().toISOString(),
    uploadedBy,
    note: note?.trim() || undefined,
    // A mandatory release raises the floor; an ordinary one keeps the last floor.
    minVersionCode: mandatory ? meta.versionCode : previous?.minVersionCode,
  };
  // The record only makes the version id exact; without it, size and time
  // still identify the file, so a failure here does not fail the upload.
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const manifestTmp = `${MANIFEST_PATH}.${process.pid}.tmp`;
    writeFileSync(manifestTmp, JSON.stringify(manifest, null, 2));
    renameSync(manifestTmp, MANIFEST_PATH);
  } catch (e) {
    console.warn('[APK release] could not write the upload record:', e);
  }

  return apkReleaseInfo(target);
}

// ── Updates straight from GitHub ───────────────────────────────────────────
// The "Build Native APKs" workflow publishes each app's split APKs plus a
// small JSON manifest (version and per-ABI files) to the apk-latest release.
// With this source on, the in-app updater is pointed at that release instead
// of the APK uploaded above. Off by default: an installation that ships its
// own branded APK must not have it replaced by the generic build.

export type ApkSource = 'upload' | 'github';

const SOURCE_PATH = join(DATA_DIR, 'source.json');
const GITHUB_BASE = apkGithubBase(process.env.APK_GITHUB_REPO);
const GITHUB_CACHE_MS = 10 * 60 * 1000;

export function getApkSource(): ApkSource {
  try {
    return JSON.parse(readFileSync(SOURCE_PATH, 'utf-8')).source === 'github' ? 'github' : 'upload';
  } catch {
    return 'upload';
  }
}

export function setApkSource(source: ApkSource) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(SOURCE_PATH, JSON.stringify({ source }));
}

interface GithubManifest {
  versionName: string;
  builtAt?: string;
  files: Record<string, { name: string; size?: number; versionCode: number }>;
}

const githubCache = new Map<ApkTarget, { at: number; manifest: GithubManifest | null }>();

async function githubManifest(target: ApkTarget): Promise<GithubManifest | null> {
  if (!GITHUB_BASE) return null;
  const hit = githubCache.get(target);
  if (hit && Date.now() - hit.at < GITHUB_CACHE_MS) return hit.manifest;
  let manifest: GithubManifest | null = null;
  try {
    const signal = AbortSignal.timeout(8000);
    let res = await fetch(`${GITHUB_BASE}/hadramout-${target}-manifest.json`, { signal, cache: 'no-store' });
    if (res.status === 404) {
      res = await fetch(`${GITHUB_BASE}/salfanet-${target}-manifest.json`, { signal, cache: 'no-store' });
    }
    if (res.ok) {
      const json = (await res.json()) as GithubManifest;
      if (json && typeof json.versionName === 'string' && json.files && typeof json.files === 'object') manifest = json;
    }
  } catch {
    // GitHub unreachable: the caller falls back to the uploaded APK.
  }
  // A failed lookup is remembered briefly too, so a blocked network does not stall every app start.
  githubCache.set(target, { at: manifest ? Date.now() : Date.now() - GITHUB_CACHE_MS + 60_000, manifest });
  return manifest;
}

/** The GitHub build for this phone's ABI (arm64 when unspecified), or null when none can be offered. */
export async function githubReleaseInfo(target: ApkTarget, abi?: string | null): Promise<ApkReleaseInfo | null> {
  const manifest = await githubManifest(target);
  if (!manifest || !GITHUB_BASE) return null;
  const file = selectApkAsset(manifest, target, abi);
  if (!file) return null;
  return {
    target,
    label: APK_RELEASES[target].label,
    available: true,
    size: file.size,
    updatedAt: manifest.builtAt,
    url: `${GITHUB_BASE}/${file.name}`,
    versionCode: file.versionCode,
    versionName: manifest.versionName,
    note: 'من GitHub',
  };
}
