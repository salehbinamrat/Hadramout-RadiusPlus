import 'server-only'
import { prisma } from '@/server/db/client'
import { workloadGuard } from '@/server/runtime/workload-guard'
import { logActivity } from '@/server/services/activity-log.service'
import * as fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { formatWIB, nowWIB } from '@/lib/timezone'
import { openArchive } from '../crypto/backup-stream'
import { dumpDatabase, liveSchema, parseDbUrl, verifyCopy, withRestoreWorkspace } from './backup-mariadb'

// Never put successful backups in a world-writable temporary directory.
async function ensureBackupDir() {
  for (const dir of ['/var/backups/salfanet', join(homedir(), '.local', 'share', 'hadramout', 'backups')]) {
    try {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 })
      const stat = await fs.lstat(dir)
      if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o022) ||
          await fs.realpath(dir) !== dir) continue
      await fs.access(dir, fs.constants.W_OK)
      return dir
    } catch { /* try the application account's private directory */ }
  }
  throw Error('تعذّر فتح مجلد نسخ احتياطي آمن.')
}

export async function createBackup(type: 'auto' | 'manual' = 'manual') {
  const dir = await ensureBackupDir()
  const id = crypto.randomUUID()
  const timestamp = formatWIB(nowWIB(), 'yyyy-MM-dd_HH-mm-ss')
  const company = await prisma.company.findFirst({ select: { name: true } })
  const slug = company?.name?.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'backup'
  const encrypted = process.env.BACKUP_ENCRYPTION_ENABLED !== 'false'
  const filename = `${slug}_${timestamp}_${id}.sql${encrypted ? '.gz.enc' : ''}`
  const filepath = join(dir, filename)
  const staging = join(dir, '.' + id + '.partial')
  let published = false
  try {
    const out = await fs.open(staging, 'wx+', 0o600)
    try {
      await dumpDatabase(dir, out, encrypted)
      await out.sync()
    } finally {
      await out.close()
    }
    await fs.rename(staging, filepath)
    published = true
    const { size } = await fs.stat(filepath)
    const backup = await prisma.backupHistory.create({
      data: { id, filename, filepath, filesize: size, type, status: 'success', method: 'local', createdAt: nowWIB() },
    })
    return { success: true, backup, filepath }
  } catch {
    if (published) await fs.unlink(filepath).catch(() => {})
    const message = 'تعذّر إنشاء النسخة. راجع المساحة ومفتاح التشفير وصلاحيات تصدير MariaDB.'
    await prisma.backupHistory.create({
      data: { id, filename, filepath: null, filesize: 0, type, status: 'failed', method: 'local', error: message, createdAt: nowWIB() },
    }).catch(() => {})
    throw Error(message)
  } finally {
    await fs.unlink(staging).catch(() => {})
  }
}

/**
 * Delete backup file and database record
 */
export async function deleteBackup(id: string) {
  try {
    const backup = await prisma.backupHistory.findUnique({
      where: { id },
    });
    
    if (!backup) {
      throw new Error('Backup not found');
    }
    
    if (backup.filepath) {
      try {
        await fs.unlink(backup.filepath);
        console.log('[Delete] File deleted:', backup.filepath);
      } catch (_err) {
        console.error('[Delete] File not found or already deleted:', backup.filepath);
      }
    }
    
    await prisma.backupHistory.delete({
      where: { id },
    });
    
    console.log('[Delete] Backup record deleted:', id);
    
    return {
      success: true,
      message: 'Backup deleted successfully',
    };
  } catch (error: any) {
    console.error('[Delete] Error:', error);
    throw new Error('Delete failed: ' + error.message);
  }
}

/**
 * Get backup history from database
 */
export async function getBackupHistory(limit: number = 50) {
  return await prisma.backupHistory.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

/**
 * Get database health information
 */
export async function getDatabaseHealth() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('DATABASE_URL not configured');
  }

  const { user: _user, password: _password, host: _host, database } = parseDbUrl(dbUrl);

  try {
    const sizeResult = await prisma.$queryRaw<any[]>`
      SELECT 
        ROUND(SUM(data_length + index_length) / 1024 / 1024, 2) as size_mb
      FROM information_schema.tables 
      WHERE table_schema = ${database}
    `;
    const sizeMB = sizeResult[0]?.size_mb || 0;
    
    const tableResult = await prisma.$queryRaw<any[]>`
      SELECT COUNT(*) as count
      FROM information_schema.tables 
      WHERE table_schema = ${database}
    `;
    const tableCount = Number(tableResult[0]?.count || 0);
    
    const connResult = await prisma.$queryRaw<any[]>`
      SHOW STATUS LIKE 'Threads_connected'
    `;
    const connections = connResult[0]?.Value || '0';
    
    const maxConnResult = await prisma.$queryRaw<any[]>`
      SHOW VARIABLES LIKE 'max_connections'
    `;
    const maxConnections = maxConnResult[0]?.Value || '100';
    
    const uptimeResult = await prisma.$queryRaw<any[]>`
      SHOW STATUS LIKE 'Uptime'
    `;
    const uptimeSeconds = parseInt(uptimeResult[0]?.Value || '0');
    const uptimeDays = Math.floor(uptimeSeconds / 86400);
    const uptimeHours = Math.floor((uptimeSeconds % 86400) / 3600);
    const uptime = `${uptimeDays}d ${uptimeHours}h`;
    
    const lastBackup = await prisma.backupHistory.findFirst({
      where: { status: 'success' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    
    // Determine health status
    let status: 'healthy' | 'warning' | 'error' = 'healthy';
    const connPercent = (parseInt(connections) / parseInt(maxConnections)) * 100;
    
    if (connPercent > 80) {
      status = 'warning';
    }
    if (connPercent > 95) {
      status = 'error';
    }
    
    return {
      success: true,
      health: {
        status,
        size: `${sizeMB} MB`,
        tables: tableCount,
        connections: `${connections}/${maxConnections}`,
        lastBackup: lastBackup?.createdAt.toISOString() || null,
        uptime,
      },
    };
  } catch (error: any) {
    console.error('[Health] Error:', error);
    return {
      success: false,
      health: {
        status: 'error' as const,
        size: 'N/A',
        tables: 0,
        connections: 'N/A',
        lastBackup: null,
        uptime: 'N/A',
      },
      error: error.message,
    };
  }
}

/**
 * Cleanup old backups (keep last N)
 */
export async function cleanupOldBackups(keepLast: number = 7) {
  try {
    const allBackups = await prisma.backupHistory.findMany({
      where: { status: 'success' },
      orderBy: { createdAt: 'desc' },
    });
    
    // Skip first N (keep these)
    const toDelete = allBackups.slice(keepLast);
    
    console.log(`[Cleanup] Found ${allBackups.length} backups, will delete ${toDelete.length} old backups`);
    
    let deleted = 0;
    for (const backup of toDelete) {
      try {
        await deleteBackup(backup.id);
        deleted++;
      } catch (err) {
        console.error(`[Cleanup] Failed to delete ${backup.id}:`, err);
      }
    }
    
    console.log(`[Cleanup] Deleted ${deleted}/${toDelete.length} old backups`);
    
    return {
      success: true,
      deleted,
      total: toDelete.length,
    };
  } catch (error: any) {
    console.error('[Cleanup] Error:', error);
    throw new Error('Cleanup failed: ' + error.message);
  }
}

/** Report success only after a real import in a separate socket-only MariaDB. */
export async function runBackupRestoreDrill() {
  const latest = await prisma.backupHistory.findFirst({
    where: { status: 'success' }, orderBy: { createdAt: 'desc' },
  })
  const filename = latest?.filename ?? null
  const slot = workloadGuard.acquire('db_backup', 'scheduled-drill')
  try {
    if (!slot.acquired || !latest?.filepath) throw Error('Unavailable')
    const archive = await openArchive(latest.filepath)
    try {
      const expected = await liveSchema()
      const proof = await withRestoreWorkspace(dir => verifyCopy(dir, archive, latest.filename, expected))
      const messageAr = 'نجح استيراد النسخة في مثيل MariaDB معزول وتطابق المخطط.'
      await logActivity({
        username: 'system', action: 'backup_restore_drill', module: 'system', description: messageAr,
        status: 'success', metadata: { filename, ...proof },
      })
      return { success: true, filename, ...proof, messageAr }
    } finally {
      await archive.close()
    }
  } catch {
    const messageAr = !slot.acquired ? (slot.messageAr ?? 'المهمة مشغولة.') :
      !latest?.filepath ? 'لا توجد نسخة احتياطية ناجحة متاحة للفحص.' :
      'فشل الاستيراد المعزول أو التحقق من النسخة. راجع مخطط القاعدة والمفتاح والمساحة وأدوات MariaDB.'
    await logActivity({
      username: 'system', action: 'backup_restore_drill', module: 'system', description: messageAr,
      status: 'error', metadata: { filename },
    })
    return { success: false, filename, encrypted: !!filename?.endsWith('.enc'), verifiedBytes: 0, sha256: null, messageAr }
  } finally {
    if (slot.acquired) slot.release?.()
  }
}
