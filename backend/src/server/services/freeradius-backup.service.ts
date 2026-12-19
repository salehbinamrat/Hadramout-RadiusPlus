import 'server-only';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'child_process';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { getAppDir } from '@/server/app-version';

/**
 * Backup and restore of the FreeRADIUS configuration (/etc/freeradius/3.0).
 *
 * The runtime-only paths below are provisioned by the host. Do not bundle host configuration,
 * uploads or backups into the standalone application during the build.
 * Archives live outside the app directory: deploy.sh can rsync --delete
 * the app directory, which would take the backups with it.
 *
 * Restore never runs a shell with archive content: an uploaded archive is
 * untrusted, and the backend runs as root. Before anything is overwritten
 * the current config is archived, the restored config is checked with
 * `freeradius -C`, and on failure the previous files are put back, so a
 * bad archive cannot leave RADIUS (and every customer login) down.
 */

export const FR_DIR = process.env.SALFANET_FR_DIR || '/etc/freeradius/3.0';
export const BACKUP_DIR = process.env.SALFANET_FR_BACKUP_DIR || '/var/data/salfanet/backups/freeradius';
export const LOG_FILE = '/tmp/salfanet-fr-backup.log';
export const SAFE_BACKUP_FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9_\-.]*\.tar\.gz$/;
const KEEP_BACKUPS = 15;

/** The files Salfanet's installer writes; the rest of FreeRADIUS stays as the package installed it. */
const FILES_TO_RESTORE = [
  'clients.conf',
  'clients.d/nas-from-db.conf',
  'mods-available/sql',
  'mods-available/rest',
  'mods-available/mschap',
  'mods-enabled/sql',
  'mods-enabled/rest',
  'policy.d/filter',
  'sites-available/default',
  'sites-available/coa',
  'sites-enabled/default',
  'sites-enabled/coa',
];

/**
 * Settings that belong to this server, not to the config being restored.
 * A backup from another server carries that server's database login and
 * API address; restoring them here would cut RADIUS off from its database.
 */
const LOCAL_SETTINGS: Record<string, string[]> = {
  'mods-available/sql': ['server', 'port', 'login', 'password', 'radius_db'],
  'mods-available/rest': ['connect_uri'],
};

export interface BackupFile {
  name: string;
  size: number;
  createdAt: string;
}

export function backupDir(): string {
  mkdirSync(BACKUP_DIR, { recursive: true, mode:0o700 });
  // Archives made before the move lived in <app>/backups/freeradius.
  const legacy = path.join(getAppDir(), 'backups', 'freeradius');
  if (existsSync(legacy)) {
    for (const f of readdirSync(legacy)) {
      if (!SAFE_BACKUP_FILENAME.test(f)) continue;
      const target = path.join(/*turbopackIgnore: true*/ BACKUP_DIR,f);
      if (existsSync(/*turbopackIgnore: true*/ target)) continue;
      try {
        renameSync(path.join(legacy, f), target);
      } catch {
        copyFileSync(path.join(legacy, f), target);
      }
    }
  }
  return BACKUP_DIR;
}

/** Absolute path of a backup by name, or null for a name that is not a plain backup file name. */
export function backupPath(name: string): string | null {
  if (!SAFE_BACKUP_FILENAME.test(name)) return null;
  const dir = path.resolve(/*turbopackIgnore: true*/ backupDir());
  const p = path.resolve(dir, name);
  return p.startsWith(dir + path.sep) ? p : null;
}

export function listBackups(): BackupFile[] {
  try {
    const dir = backupDir();
    const files:BackupFile[] = [];
    for (const name of readdirSync(/*turbopackIgnore: true*/ dir)) {
      if (!SAFE_BACKUP_FILENAME.test(name)) continue;
      try {
        const st = lstatSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir,name));
        if (st.isFile()) files.push({name, size:st.size, createdAt:st.mtime.toISOString()});
      } catch (e) {
        // Concurrent rotation can remove one file between reading the directory and stat.
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    return files.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function errText(e: unknown): string {
  const err = e as { stderr?: Buffer | string; stdout?: Buffer | string; message?: string };
  const out = `${err.stderr?.toString() ?? ''}\n${err.stdout?.toString() ?? ''}`.trim();
  return out || err.message || String(e);
}

/** Archives /etc/freeradius/3.0 as <dir>/3.0/... and returns the file name. */
export function createBackup(suffix = ''): string {
  if (!existsSync(/*turbopackIgnore: true*/ FR_DIR)) throw new Error(`مجلد FreeRADIUS غير موجود: ${FR_DIR}`);
  if (suffix && !/^[a-zA-Z0-9_-]{1,64}$/.test(suffix)) throw Error('لاحقة اسم النسخة غير صالحة.');
  const name = `freeradius-config-${stamp()}-${randomUUID()}${suffix ? `-${suffix}` : ''}.tar.gz`;
  const dir = backupDir();
  const tmp = path.join(dir, `.${name}.tmp`);
  try {
    execFileSync('tar', ['-czf', tmp, '-C', path.dirname(FR_DIR), path.basename(FR_DIR)], { stdio: 'pipe' });
    renameSync(tmp, path.join(dir, name));
  } catch (e) {
    rmSync(tmp, { force: true });
    throw new Error(`تعذّر إنشاء الأرشيف: ${errText(e)}`);
  }
  // Keep the newest ones.
  // Keep this archive even if several files have the same timestamp.
  const obsolete = listBackups().filter(file=>file.name !== name).slice(KEEP_BACKUPS-1);
  for (const old of obsolete) rmSync(path.join(/*turbopackIgnore: true*/ dir, old.name), { force: true });
  return name;
}

/** Runs a backup and writes the log the backup page polls. */
export function runBackupWithLog(): { ok: boolean; file?: string; log: string } {
  const lines = [
    '=== FreeRADIUS Backup ===',
    `الوقت: ${new Date().toLocaleString('ar-YE', { timeZone: process.env.TZ || 'Asia/Aden' })}`,
    `المصدر ${FR_DIR}`,
    `الوجهة ${BACKUP_DIR}`,
    '',
  ];
  let result: { ok: boolean; file?: string };
  try {
    const file = createBackup();
    const size = statSync(path.join(BACKUP_DIR, file)).size;
    lines.push('✔ اكتمل النسخ الاحتياطي', `✔ الحجم: ${(size / 1024).toFixed(1)} KB`, '', `BACKUP_FILE: ${file}`);
    result = { ok: true, file };
  } catch (e) {
    lines.push(`✘ ERROR: ${e instanceof Error ? e.message : String(e)}`);
    result = { ok: false };
  }
  const log = lines.join('\n');
  try {
    writeFileSync(LOG_FILE, log);
  } catch {
    // The page also gets the log in the response.
  }
  return { ...result, log };
}

export function readBackupLog(): string {
  try {
    return existsSync(LOG_FILE) ? readFileSync(LOG_FILE, 'utf-8') : '';
  } catch {
    return '';
  }
}

/**
 * Checks an archive before it is kept: readable gzip tar, no absolute
 * paths or "..", and FreeRADIUS config inside.
 */
export function validateArchive(archive: string): string | null {
  let listing: string;
  try {
    listing = execFileSync('tar', ['-tzf', archive], { stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 }).toString();
  } catch {
    return 'الملف غير صالح أو ليس أرشيف .tar.gz.';
  }
  const entries = listing.split(/\r?\n/).filter(Boolean);
  if (entries.length === 0) return 'الأرشيف فارغ.';
  if (entries.length > 5000) return 'يحتوي الأرشيف على عدد ملفات أكبر من المسموح لإعدادات FreeRADIUS.';
  if (entries.some((e) => e.startsWith('/') || e.split('/').includes('..'))) return 'الأرشيف يحتوي على مسار غير آمن.';
  if (!entries.some((e) => /(^|\/)clients\.conf$/.test(e))) return 'هذا الأرشيف ليس نسخة احتياطية لإعدادات FreeRADIUS (ملف clients.conf مفقود).';
  return null;
}

/** Where clients.conf is in an extracted archive: the root or one folder down (3.0/). */
function configRoot(extracted: string): string | null {
  if (existsSync(path.join(extracted, 'clients.conf'))) return extracted;
  for (const entry of readdirSync(extracted, { withFileTypes: true })) {
    if (entry.isDirectory() && existsSync(path.join(extracted, entry.name, 'clients.conf'))) {
      return path.join(extracted, entry.name);
    }
  }
  return null;
}

function settingValue(content: string, key: string): string | null {
  const m = content.match(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*(.+)$`, 'm'));
  return m ? m[1].trim() : null;
}

/** Puts this server's own values for [keys] into [content]. */
function keepLocalSettings(content: string, current: string, keys: string[], log: string[], file: string): string {
  let out = content;
  for (const key of keys) {
    const local = settingValue(current, key);
    if (local === null) continue;
    const re = new RegExp(`^([ \\t]*${key}[ \\t]*=[ \\t]*).+$`, 'm');
    if (re.test(out) && settingValue(out, key) !== local) {
      out = out.replace(re, (_m, lead: string) => `${lead}${local}`);
      log.push(`  ${file}: تم الاحتفاظ بقيمة ${key} من هذا الخادم`);
    }
  }
  return out;
}

/**
 * Copies the restorable files from [srcRoot] into FR_DIR.
 * Symlinks are recreated only when they point inside FR_DIR.
 */
function copyConfig(srcRoot: string, log: string[], keepLocal: boolean): number {
  let restored = 0;
  for (const f of FILES_TO_RESTORE) {
    const src = path.join(/*turbopackIgnore: true*/ srcRoot, f);
    const dest = path.join(/*turbopackIgnore: true*/ FR_DIR, f);
    let st;
    try {
      st = lstatSync(src);
    } catch {
      log.push(`  تم التخطي (غير موجود في النسخة الاحتياطية): ${f}`);
      continue;
    }
    mkdirSync(path.dirname(dest), { recursive: true });
    if (st.isSymbolicLink()) {
      const target = readlinkSync(src);
      const resolved = path.resolve(path.dirname(dest), target);
      if (!resolved.startsWith(FR_DIR + path.sep)) {
        log.push(`  تم التخطي (رابط رمزي خارج ${FR_DIR}): ${f} → ${target}`);
        continue;
      }
      rmSync(dest, { force: true });
      symlinkSync(target, dest);
      log.push(`✔ ${f} → ${target}`);
    } else if (st.isFile()) {
      const local = keepLocal ? LOCAL_SETTINGS[f] : undefined;
      if (local && existsSync(/*turbopackIgnore: true*/ dest) && !lstatSync(/*turbopackIgnore: true*/ dest).isSymbolicLink()) {
        const content = keepLocalSettings(readFileSync(/*turbopackIgnore: true*/ src, 'utf-8'), readFileSync(/*turbopackIgnore: true*/ dest, 'utf-8'), local, log, f);
        rmSync(dest, { force: true });
        writeFileSync(dest, content);
      } else {
        // Remove first: a symlink at dest would make the copy write through to its target.
        rmSync(dest, { force: true });
        copyFileSync(src, dest);
      }
      log.push(`✔ ${f}`);
    } else {
      log.push(`  تم التخطي (ليس ملفاً): ${f}`);
      continue;
    }
    restored++;
  }
  return restored;
}

function extract(archive: string): { dir: string; root: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'fr-restore-'));
  try {
    execFileSync('tar', ['-xzf', archive, '-C', dir, '--no-same-owner', '--no-same-permissions'], { stdio: 'pipe' });
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`تعذر فتح الأرشيف: ${errText(e)}`);
  }
  const root = configRoot(dir);
  if (!root) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error('هذا الأرشيف ليس نسخة احتياطية لإعدادات FreeRADIUS (ملف clients.conf مفقود).');
  }
  return { dir, root };
}

function fixOwnership() {
  try {
    execFileSync('chown', ['-R', 'freerad:freerad', FR_DIR], { stdio: 'pipe' });
  } catch {
    // Not fatal: the files keep root ownership, which FreeRADIUS can still read.
  }
}

/** `freeradius -C`: null when the config loads, else the end of its output. */
function checkConfig(): string | null {
  // Debian/Ubuntu name the binary freeradius; other distros radiusd.
  for (const bin of ['freeradius', 'radiusd']) {
    try {
      execFileSync(/*turbopackIgnore: true*/ bin, ['-Cxm', '-lstdout'], { stdio: 'pipe', timeout: 30000 });
      return null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      return errText(e).split('\n').slice(-12).join('\n');
    }
  }
  return 'برنامج freeradius غير مثبت، تعذر فحص الإعدادات.';
}

export interface RestoreResult {
  success: boolean;
  restored: number;
  log: string;
  error?: string;
  safetyBackup?: string;
}

export function restoreBackup(file: string, { keepLocal = true } = {}): RestoreResult {
  const archive = backupPath(file);
  if (!archive || !existsSync(/*turbopackIgnore: true*/ archive)) return { success: false, restored: 0, log: '', error: 'ملف النسخة الاحتياطية غير موجود.' };

  const log: string[] = [];
  const invalid = validateArchive(archive);
  if (invalid) return { success: false, restored: 0, log: `✘ ${invalid}`, error: invalid };

  let work: { dir: string; root: string } | null = null;
  let safety: string | undefined;
  try {
    work = extract(archive);
    log.push('✔ فُتح الأرشيف');

    safety = createBackup('before-restore');
    log.push(`✔ تم حفظ الإعدادات الحالية أولًا: ${safety}`);

    const restored = copyConfig(work.root, log, keepLocal);
    fixOwnership();

    const problem = checkConfig();
    if (problem) {
      log.push('✘ رفض FreeRADIUS إعدادات الاستعادة:', problem);
      // Put the previous files back.
      const back = extract(path.join(/*turbopackIgnore: true*/ BACKUP_DIR, safety));
      try {
        copyConfig(back.root, [], false);
      } finally {
        rmSync(back.dir, { recursive: true, force: true });
      }
      fixOwnership();
      log.push('↺ تمت استعادة الإعدادات السابقة ولم يُعد تشغيل FreeRADIUS.');
      return { success: false, restored: 0, log: log.join('\n'), error: 'أُلغيت الاستعادة لعدم صلاحية الإعدادات المسترجعة.', safetyBackup: safety };
    }
    log.push('✔ اجتازت الإعدادات فحص freeradius -C');

    // A HUP reloads modules only; clients.conf and sites need a restart.
    try {
      execFileSync('systemctl', ['restart', 'freeradius'], { stdio: 'pipe', timeout: 30000 });
      const state = execFileSync('systemctl', ['is-active', 'freeradius'], { stdio: 'pipe' }).toString().trim();
      log.push(state === 'active' ? '✔ أعيد تشغيل FreeRADIUS' : `⚠ حالة FreeRADIUS بعد إعادة التشغيل ${state}`);
    } catch (e) {
      log.push(`⚠ فشل إعادة تشغيل FreeRADIUS: ${errText(e).split('\n').slice(-3).join(' ')}`);
    }
    return { success: true, restored, log: log.join('\n'), safetyBackup: safety };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.push(`✘ ERROR: ${msg}`);
    return { success: false, restored: 0, log: log.join('\n'), error: msg, safetyBackup: safety };
  } finally {
    if (work) rmSync(work.dir, { recursive: true, force: true });
  }
}

/** Saves an uploaded archive under a unique name after checking it. */
export function saveUploadedBackup(originalName: string, bytes: Buffer): string {
  const base = originalName.replace(/\.tar\.gz$/i, '').replace(/[^a-zA-Z0-9_\-.]/g, '_').replace(/^[^a-zA-Z0-9]+/, '') || 'backup';
  const name = `${base.slice(0, 80)}_upload-${stamp()}-${randomUUID()}.tar.gz`;
  const dest = path.join(backupDir(), name);
  writeFileSync(dest, bytes, {flag:'wx',mode:0o600});
  const invalid = validateArchive(dest);
  if (invalid) {
    rmSync(dest, { force: true });
    throw new Error(invalid);
  }
  return name;
}
