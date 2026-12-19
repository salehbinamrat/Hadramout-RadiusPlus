import 'server-only'
import { exec } from 'child_process';
import { promisify } from 'util';
import { prisma } from '@/server/db/client';
import * as fs from 'fs/promises';
import * as path from 'path';
import { createReadStream, createWriteStream } from 'fs';
import { createGunzip } from 'zlib';
import { pipeline } from 'stream/promises';
import { formatWIB, nowWIB } from '@/lib/timezone';
import { encryptBackupBuffer, decryptBackupBuffer, isEncryptedBackupHeader } from '@/server/crypto/backup-crypto';

const execAsync = promisify(exec);

function parseDbUrl(url: string) {
  // Format: mysql://user:pass@host:port/dbname
  // Password can be empty: mysql://user:@host:port/dbname
  const match = url.match(/mysql:\/\/([^:]+):([^@]*)@([^:]+):(\d+)\/([^?]+)/);
  if (!match) {
    throw new Error('Invalid DATABASE_URL format');
  }
  
  return {
    user: match[1],
    password: match[2] || '', // Allow empty password
    host: match[3],
    port: match[4],
    database: match[5],
  };
}

// Create backups directory if not exists
async function ensureBackupDir() {
  // Use a stable path outside the Next.js standalone dir (which changes on deploy)
  const candidates = [
    '/var/backups/salfanet',
    '/tmp/salfanet-backups',
  ];
  for (const dir of candidates) {
    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.access(dir);
      return dir;
    } catch {
      // try next candidate
    }
  }
  // Last resort: next to the app
  const fallback = path.join(process.cwd(), 'backups');
  await fs.mkdir(fallback, { recursive: true });
  return fallback;
}

/**
 * Create database backup using mysqldump
 */
export async function createBackup(type: 'auto' | 'manual' = 'manual') {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('DATABASE_URL not configured');
  }

  const { user, password, host, port, database } = parseDbUrl(dbUrl);
  
  // Generate filename with timestamp and company name
  const timestamp = formatWIB(nowWIB(), 'yyyy-MM-dd_HH-mm-ss');
  let companySlug = 'backup';
  try {
    const company = await prisma.company.findFirst({ select: { name: true } });
    if (company?.name) {
      // Sanitize: lowercase, replace spaces/special chars with underscore, max 30 chars
      companySlug = company.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .substring(0, 30) || 'backup';
    }
  } catch { /* use default slug */ }
  const filename = `${companySlug}_${timestamp}.sql`;
  
  const backupDir = await ensureBackupDir();
  const filepath = path.join(backupDir, filename);

  try {
    // Run mysqldump command
    // Use env option to pass MYSQL_PWD safely (avoids shell escaping issues with special chars)
    const command = `mysqldump -u ${user} -h ${host} -P ${port} --single-transaction --routines --triggers ${database} > "${filepath}"`;
    
    console.log('[Backup] Creating backup:', filename);
    await execAsync(command, {
      env: { ...process.env, MYSQL_PWD: password },
      maxBuffer: 10 * 1024 * 1024, // 10MB buffer for stderr output
    });
    
    let finalFilename = filename;
    let finalFilepath = filepath;
    const encryptionEnabled = process.env.BACKUP_ENCRYPTION_ENABLED !== 'false';
    const hasEncryptionKey = Boolean(
      process.env.BACKUP_ENCRYPTION_KEY || process.env.SECRET_VAULT_KEY || process.env.NEXTAUTH_SECRET,
    );

    if (encryptionEnabled && hasEncryptionKey) {
      const plainSql = await fs.readFile(filepath);
      const { encrypted } = encryptBackupBuffer(plainSql);
      finalFilename = `${filename}.gz.enc`;
      finalFilepath = path.join(/*turbopackIgnore: true*/ backupDir, finalFilename);
      await fs.writeFile(finalFilepath, encrypted, { mode: 0o600 });
      // Verify decryption header & integrity before removing plaintext dump
      decryptBackupBuffer(encrypted);
      await fs.unlink(filepath).catch(() => {});
    }

    const stats = await fs.stat(/*turbopackIgnore: true*/ finalFilepath);
    const filesize = stats.size;
    
    console.log('[Backup] Backup created successfully:', finalFilename, `(${filesize} bytes)`);
    
    const history = await prisma.backupHistory.create({
      data: {
        id: crypto.randomUUID(),
        filename: finalFilename,
        filepath: finalFilepath,
        filesize,
        type,
        status: 'success',
        method: 'local',
        createdAt: nowWIB(),
      },
    });
    
    return {
      success: true,
      backup: history,
      filepath: finalFilepath,
    };
  } catch (error: any) {
    console.error('[Backup] Error:', error);
    
    // Try to save error to database
    try {
      await prisma.backupHistory.create({
        data: {
          id: crypto.randomUUID(),
          filename,
          filepath: null,
          filesize: 0,
          type,
          status: 'failed',
          method: 'local',
          error: error.message,
          createdAt: nowWIB(),
        },
      });
    } catch (dbError) {
      console.error('[Backup] Failed to log error to database:', dbError);
    }
    
    throw new Error('Backup failed: ' + error.message);
  }
}

/**
 * Restore database from SQL file (.sql or .sql.gz / .gz)
 */
export async function restoreBackup(filepath: string) {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('DATABASE_URL not configured');
  }

  const { user, password, host, port, database } = parseDbUrl(dbUrl);

  // Support encrypted (.enc / HRBK1 header), gzip (.gz), and plain (.sql) backups
  const isEncrypted = filepath.endsWith('.enc');
  const isGzip = !isEncrypted && filepath.endsWith('.gz');
  let sqlFilepath = filepath;
  let tempDecompressed: string | null = null;

  if (isEncrypted) {
    tempDecompressed = filepath.replace(/\.enc$/, '') + `_dec_${Date.now()}.sql`;
    try {
      console.log('[Restore] Verifying & decrypting AES-256-GCM backup...');
      const rawBuf = await fs.readFile(filepath);
      if (!isEncryptedBackupHeader(rawBuf)) {
        throw new Error('ملف النسخة الاحتياطية المشفرة غير صالح أو تالف.');
      }
      const { plainSql } = decryptBackupBuffer(rawBuf);
      await fs.writeFile(tempDecompressed, plainSql, { mode: 0o600 });
      sqlFilepath = tempDecompressed;
    } catch (err: any) {
      if (tempDecompressed) await fs.unlink(tempDecompressed).catch(() => {});
      throw new Error('فشل فك تشفير النسخة الاحتياطية: ' + err.message);
    }
  } else if (isGzip) {
    tempDecompressed = filepath.replace(/\.gz$/, '') + `_decomp_${Date.now()}.sql`;
    try {
      console.log('[Restore] Decompressing gzip backup...');
      await pipeline(
        createReadStream(filepath),
        createGunzip(),
        createWriteStream(tempDecompressed)
      );
      sqlFilepath = tempDecompressed;
      console.log('[Restore] Decompressed to:', sqlFilepath);
    } catch (err: any) {
      if (tempDecompressed) await fs.unlink(tempDecompressed).catch(() => {});
      throw new Error('Failed to decompress backup file: ' + err.message);
    }
  }

  try {
    // Verify file exists
    await fs.access(sqlFilepath);

    console.log('[Restore] Restoring from:', sqlFilepath);

    // Run mysql import command - use env option for safe password passing
    const command = `mysql -u ${user} -h ${host} -P ${port} ${database} < "${sqlFilepath}"`;

    await execAsync(command, {
      env: { ...process.env, MYSQL_PWD: password },
      maxBuffer: 10 * 1024 * 1024,
    });

    console.log('[Restore] Database restored successfully');

    return {
      success: true,
      message: 'Database restored successfully',
    };
  } catch (error: any) {
    console.error('[Restore] Error:', error);
    throw new Error('Restore failed: ' + error.message);
  } finally {
    // Clean up decompressed temp file
    if (tempDecompressed) {
      await fs.unlink(tempDecompressed).catch(() => {});
    }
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

/**
 * Automated Non-Destructive Backup Restore Drill (Read-Only Verification)
 * Verifies decryption (AES-256-GCM), decompression (gzip), SHA-256 integrity,
 * and SQL dump structure of the latest successful backup without mutating MariaDB.
 */
export async function runBackupRestoreDrill(): Promise<{
  success: boolean;
  filename: string | null;
  encrypted: boolean;
  verifiedBytes: number;
  sha256: string | null;
  messageAr: string;
}> {
  const { gunzipSync } = await import('node:zlib');
  const { createHash } = await import('node:crypto');
  const { logActivity } = await import('@/server/services/activity-log.service');

  const latest = await prisma.backupHistory.findFirst({
    where: { status: 'success' },
    orderBy: { createdAt: 'desc' },
  });

  if (!latest || !latest.filepath) {
    const messageAr = 'لا توجد نسخة احتياطية ناجحة متاحة لإجراء فحص الاستعادة الدوري.';
    await logActivity({
      username: 'system',
      action: 'backup_restore_drill',
      module: 'system',
      description: messageAr,
      status: 'error',
    }).catch(() => {});
    return { success: false, filename: null, encrypted: false, verifiedBytes: 0, sha256: null, messageAr };
  }

  try {
    const rawBuf = await fs.readFile(latest.filepath);
    let plainSql: Buffer;
    let encrypted = false;
    let sha256: string;

    if (latest.filepath.endsWith('.enc') || isEncryptedBackupHeader(rawBuf)) {
      encrypted = true;
      const decrypted = decryptBackupBuffer(rawBuf);
      plainSql = decrypted.plainSql;
      sha256 = decrypted.plaintextSha256;
    } else if (latest.filepath.endsWith('.gz')) {
      plainSql = gunzipSync(rawBuf);
      sha256 = createHash('sha256').update(plainSql).digest('hex');
    } else {
      plainSql = rawBuf;
      sha256 = createHash('sha256').update(plainSql).digest('hex');
    }

    const headSample = plainSql.subarray(0, 8192).toString('utf8');
    const looksLikeSql = /CREATE TABLE|INSERT INTO|MySQL dump|MariaDB dump|DROP TABLE/i.test(headSample);
    if (plainSql.length < 64 || !looksLikeSql) {
      throw new Error('محتوى النسخة الاحتياطية لا يطابق بنية تفريغ SQL صالحة.');
    }

    const messageAr = `نجح فحص استعادة النسخة الاحتياطية (${latest.filename}) — حجم SQL المُتحقق: ${Math.round(plainSql.length / 1024)} KB.`;
    await logActivity({
      username: 'system',
      action: 'backup_restore_drill',
      module: 'system',
      description: messageAr,
      status: 'success',
      metadata: { filename: latest.filename, encrypted, verifiedBytes: plainSql.length, sha256 },
    }).catch(() => {});

    return {
      success: true,
      filename: latest.filename,
      encrypted,
      verifiedBytes: plainSql.length,
      sha256,
      messageAr,
    };
  } catch (error: any) {
    const messageAr = `فشل فحص استعادة النسخة الاحتياطية (${latest.filename}): ${error?.message || 'خطأ غير معروف'}`;
    await logActivity({
      username: 'system',
      action: 'backup_restore_drill',
      module: 'system',
      description: messageAr,
      status: 'error',
      metadata: { filename: latest.filename },
    }).catch(() => {});
    return {
      success: false,
      filename: latest.filename,
      encrypted: latest.filename.endsWith('.enc'),
      verifiedBytes: 0,
      sha256: null,
      messageAr,
    };
  }
}
