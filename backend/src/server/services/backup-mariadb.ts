import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { bounded, checkSpace, maxSqlBytes, readBackup, sink, withScratchFile, writeBackup } from '../crypto/backup-stream.ts'

type Connection = { args: string[], password: string }

export function parseDbUrl(url: string) {
  const parsed = new URL(url)
  const database = decodeURIComponent(parsed.pathname.slice(1))
  if (parsed.protocol !== 'mysql:' || !/^[A-Za-z0-9_-]{1,64}$/.test(database) || database.startsWith('-') ||
    !parsed.username || !parsed.hostname) throw Error('Invalid DATABASE_URL format')
  return {
    user: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password),
    host: parsed.hostname, port: parsed.port || '3306', database,
  }
}

function source() {
  const db = parseDbUrl(process.env.DATABASE_URL ?? '')
  return {
    db: db.database,
    password: db.password,
    args: ['--no-defaults', '--protocol=tcp', '--host=' + db.host, '--port=' + db.port, '--user=' + db.user],
  }
}

// Never inherit production connection options, application secrets or client startup files.
// stderr can contain SQL rows and credentials. It must never enter an API or activity log.
function start(binary: string, args: string[], seconds: number, password = '') {
  const child = spawn('/usr/bin/timeout', ['--kill-after=5', String(seconds), binary, ...args], {
    env: { NODE_ENV: 'production', PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C.UTF-8', MYSQL_PWD: password },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const done = new Promise<boolean>(resolve => {
    child.once('error', () => resolve(false))
    child.once('close', code => resolve(code === 0))
  })
  return { child, done }
}

async function command(binary: string, args: string[], password = '', input?: FileHandle | string) {
  const { child, done } = start(binary, args, input && typeof input !== 'string' ? 150 : 35, password)
  let output = '', tooLarge = false
  child.stdout.on('data', (chunk: Buffer) => {
    if (output.length + chunk.length > 4 * 1024 * 1024) {
      tooLarge = true
      child.kill()
    } else output += chunk.toString('utf8')
  })
  try {
    if (typeof input === 'string') await pipeline([input], child.stdin)
    else if (input) await pipeline(input.createReadStream({ start: 0, autoClose: false }), child.stdin)
    else child.stdin.end()
    if (!await done || tooLarge) throw Error('تعذّر تشغيل فحص MariaDB المعزول.')
    return output.trimEnd()
  } finally {
    if (child.exitCode === null) child.kill()
    await done
  }
}

export async function dumpDatabase(dir: string, out: FileHandle, encrypted: boolean) {
  const db = source()
  const { child, done } = start('mariadb-dump', [
    ...db.args, '--single-transaction', '--quick', '--hex-blob', '--routines', '--triggers', db.db,
  ], 240, db.password)
  child.stdin.end()
  try {
    const digest = await writeBackup(dir, child.stdout, out, encrypted)
    if (!await done) throw Error('تعذّر إكمال تصدير قاعدة البيانات.')
    return digest
  } finally {
    if (child.exitCode === null) child.kill()
    await done
  }
}

function query(connection: Connection, sql: string) {
  return command('mariadb', [...connection.args, '--batch', '--skip-column-names', '--local-infile=0',
    '--connect-timeout=2'], connection.password, sql)
}

// Only metadata is read from the active database. Counts and row checks are run
// on the isolated copy because the active accounting tables keep receiving writes.
async function schema(connection: Connection) {
  const result = await query(connection, `
    SELECT TABLE_NAME, TABLE_TYPE, ENGINE FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME;
    SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA,
           CHARACTER_SET_NAME, COLLATION_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION;
    SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, SUB_PART FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;
    SELECT ROUTINE_NAME, ROUTINE_TYPE, DEFINER, SHA2(ROUTINE_DEFINITION,256)
      FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE() ORDER BY ROUTINE_NAME, ROUTINE_TYPE;
    SELECT TABLE_NAME, DEFINER, SHA2(VIEW_DEFINITION,256)
      FROM information_schema.VIEWS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME;
    SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
      FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE()
      ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION;
    SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, UPDATE_RULE, DELETE_RULE
      FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()
      ORDER BY TABLE_NAME, CONSTRAINT_NAME;
    SELECT TRIGGER_NAME, EVENT_MANIPULATION, EVENT_OBJECT_TABLE, ACTION_TIMING, DEFINER,
      SHA2(ACTION_STATEMENT,256) FROM information_schema.TRIGGERS
      WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME;
  `)
  if (!result) throw Error('تعذّر قراءة المخطط.')
  return createHash('sha256').update(result).digest('hex')
}

export function liveSchema() {
  const db = source()
  return schema({ ...db, args: [...db.args, '--database=' + db.db] })
}

// A private server per restore, no shared daemon or TCP connection and no
// production DB options. Even a schema-qualified statement cannot target live data.
async function inspectCopy(dir: string, sql: FileHandle, expected: string, exportTo?: FileHandle) {
  const data = join(dir, 'db'), socket = join(dir, 'db.sock')
  if (process.getuid?.() === 0 || Buffer.byteLength(socket) >= 100) throw Error('شغّل الفحص بحساب الخدمة غير الجذري ومسار مؤقت قصير.')
  await mkdir(join(dir, 'files'), { mode: 0o700 })
  await command('mariadb-install-db', ['--no-defaults', '--datadir=' + data,
    '--skip-test-db', '--auth-root-authentication-method=normal'])
  const { child, done } = start('mariadbd', [
    '--no-defaults', '--datadir=' + data, '--socket=' + socket, '--pid-file=' + join(dir, 'pid'),
    '--tmpdir=' + dir, '--secure-file-priv=' + join(dir, 'files'), '--skip-networking', '--skip-name-resolve',
    '--local-infile=0', '--event-scheduler=DISABLED', '--skip-log-bin', '--performance-schema=OFF',
    '--innodb-buffer-pool-size=32M', '--key-buffer-size=4M', '--aria-pagecache-buffer-size=8M',
    '--max-connections=10', '--table-open-cache=128', '--max-statement-time=60',
  ], exportTo ? 350 : 225)
  child.stdin.end()
  child.stdout.resume()
  try {
    const args = ['--no-defaults', '--protocol=socket', '--socket=' + socket]
    const setup = { args: [...args, '--user=root'], password: '' }
    const writer = {
      args: [...args, '--user=hr_copy', '--database=restored'],
      password: randomBytes(32).toString('hex'),
    }
    let fingerprint = ''
    for (let i = 0; i < 80 && child.exitCode === null; i++) {
      fingerprint = await query(setup, 'SELECT @@datadir, @@skip_networking, @@local_infile').catch(() => '')
      if (fingerprint) break
      await pause(200)
    }
    if (fingerprint !== data + '/\t1\t0') throw Error('تعذّر إثبات عزل قاعدة الاختبار.')
    // SET USER preserves the dump's original trigger DEFINER. Remove the bootstrap
    // administrators before processing any uploaded SQL. No FILE or server grants.
    await query(setup, `
      CREATE DATABASE restored CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
      CREATE USER 'hr_copy'@'localhost' IDENTIFIED BY '${writer.password}';
      GRANT ALL ON restored.* TO 'hr_copy'@'localhost';
      GRANT SET USER ON *.* TO 'hr_copy'@'localhost';
      DELETE FROM mysql.global_priv WHERE User = 'root';
      FLUSH PRIVILEGES;
    `)
    // --binary-mode in batch disables interactive client commands. Never pass
    // the uploaded stream to a shell, the administrative user or the live server.
    await command('mariadb', [...writer.args, '--batch', '--binary-mode', '--local-infile=0',
      '--skip-reconnect', '--default-character-set=utf8mb4'], writer.password, sql)
    if (await schema(writer) !== expected) throw Error('لم يتطابق مخطط النسخة مع القاعدة الحالية.')
    await command('mariadb-check', [...writer.args.slice(0, -1), '--check', '--quick', 'restored'], writer.password)
    const result = await query(writer, `
      SELECT (SELECT COUNT(*) FROM pppoe_users), (SELECT COUNT(*) FROM invoices),
        (SELECT COUNT(*) FROM payments), (SELECT COUNT(*) FROM transactions),
        (SELECT COUNT(*) FROM hotspot_vouchers), (SELECT COUNT(*) FROM radacct),
        (SELECT COUNT(*) FROM payments p LEFT JOIN invoices i ON p.invoiceId=i.id WHERE i.id IS NULL);
    `)
    if (!/^([0-9]+\t){6}0$/.test(result)) throw Error('تعذّر التحقق من جداول المشتركين والمحاسبة.')
    const [subscribers, invoices, payments, transactions, cards, sessions] = result.split('\t').map(Number)
    if (exportTo) {
      // Offline recovery only. Re-dump the checked, isolated instance with no
      // DROP TABLE directives. Never replay the original uploaded file at cutover.
      const exportJob = start('mariadb-dump', [...writer.args.slice(0, -1), '--single-transaction',
        '--quick', '--skip-add-drop-table', '--skip-add-locks', '--triggers', '--routines', '--hex-blob', 'restored'],
        120, writer.password)
      exportJob.child.stdin.end()
      try {
        await pipeline(exportJob.child.stdout, bounded(dir, maxSqlBytes), sink(exportTo))
        if (!await exportJob.done) throw Error('تعذّر تصدير النسخة المعزولة.')
        await exportTo.sync()
      } finally {
        if (exportJob.child.exitCode === null) exportJob.child.kill()
        await exportJob.done
      }
    }
    return { subscribers, invoices, payments, transactions, cards, sessions }
  } finally {
    if (child.exitCode === null) child.kill()
    await done
  }
}

export async function withRestoreWorkspace<T>(run: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), 'hr-verify-'))
  try {
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function verifyCopy(dir: string, archive: FileHandle, suffix: string, expected: string,
  recovery?: { sha256: string; exportTo: FileHandle }) {
  return withScratchFile(dir, async sql => {
    const proof = await readBackup(dir, archive, suffix, sql)
    if (recovery && recovery.sha256 !== proof.sha256) throw Error('فشل تطابق بصمة البيانات.')
    // mariadb-dump can be truncated between two complete statements.
    const tail = Buffer.alloc(Math.min(1024, proof.verifiedBytes))
    await sql.read(tail, 0, tail.length, proof.verifiedBytes - tail.length)
    if (!/-- Dump completed(?: on [^\r\n]+)?\s*$/.test(tail.toString('utf8'))) {
      throw Error('لم يُعثر على خاتمة تفريغ قاعدة البيانات.')
    }
    await checkSpace(dir, proof.verifiedBytes * 2 + 192 * 1024 * 1024)
    const counts = await inspectCopy(dir, sql, expected, recovery?.exportTo)
    return { ...proof, counts, schema: expected }
  })
}
