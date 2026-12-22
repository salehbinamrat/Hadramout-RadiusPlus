import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createHash } from 'node:crypto';

const ROOT = path.resolve(__dirname, '..');
const SRC_ROOT = path.join(ROOT, 'src');
const _SCHEMA_PATH = path.join(ROOT, 'prisma', 'schema.prisma');
const MIGRATIONS_DIR = path.join(ROOT, 'prisma', 'migrations');

function readFile(absPath: string): string {
  return fs.readFileSync(absPath, 'utf-8');
}

function readSrc(relPath: string): string {
  return readFile(path.join(SRC_ROOT, relPath));
}

describe('Phase 8 — Final Production Hardening', () => {

  // ─── 1. Permission Matrix — all API routes use requirePermission ────────
  describe('Permission matrix — requirePermission adoption', () => {
    it('only cron/route.ts still uses getServerSession in api/', () => {
      const apiDir = path.join(SRC_ROOT, 'app', 'api');
      const files: string[] = [];
      function walk(dir: string) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) walk(full);
          else if (e.name.endsWith('.ts')) files.push(full);
        }
      }
      walk(apiDir);
      const offenders = files.filter(f => {
        const content = readFile(f);
        return content.includes('getServerSession') && !f.includes(path.join('cron', 'route.ts'));
      });
      expect(offenders).toEqual([]);
    });

    it('requirePermission middleware exists', () => {
      const middleware = readSrc('server/middleware/api-auth.ts');
      expect(middleware).toMatch(/export.*requirePermission/);
    });

    it('permissions seed file contains settings.cron', () => {
      const seeds = readFile(path.join(ROOT, 'prisma', 'seeds', 'permissions.ts'));
      expect(seeds).toMatch(/settings\.cron/);
    });
  });

  // ─── 2. Cron History Cleanup — batched deletion ─────────────────────────
  describe('Cron history — batched cleanup', () => {
    it('cron route uses batched deletion for history cleanup', () => {
      const cronRoute = readSrc('app/api/cron/route.ts');
      // Should use $executeRawUnsafe or a loop with LIMIT for batched deletes
      expect(cronRoute).toMatch(/runCronHistoryCleanup|cronHistoryCleanup/i);
      // Should NOT use a single deleteMany for the whole cleanup
      const cleanupSection = cronRoute.match(/function runCronHistoryCleanup[\s\S]*?\n\}/);
      if (cleanupSection) {
        expect(cleanupSection[0]).toMatch(/LIMIT|batch|DELETE/i);
      }
    });

    it('cron history retention is 30 days', () => {
      const cronRoute = readSrc('app/api/cron/route.ts');
      // Retention expressed as 30 * 24 * 60 * 60 * 1000 ms or INTERVAL 30 day
      expect(cronRoute).toMatch(/30.*24.*60.*60|INTERVAL.*30|retention.*30/i);
    });
  });

  // ─── 3. DEAD Task Alerting ──────────────────────────────────────────────
  describe('DEAD task alerting via Telegram', () => {
    it('alert.service.ts exists and exports alert functions', () => {
      const alertService = readSrc('server/services/notifications/alert.service.ts');
      expect(alertService).toMatch(/export.*function|export.*const/);
      expect(alertService).toMatch(/DEAD|dead/i);
    });

    it('external-task.service.ts calls alert on DEAD state', () => {
      const taskService = readSrc('server/services/external-task.service.ts');
      expect(taskService).toMatch(/alert|notifyDead|sendDeadAlert/i);
    });

    it('radius-sync-queue.service.ts calls alert on DEAD state', () => {
      const radiusService = readSrc('server/services/radius/radius-sync-queue.service.ts');
      expect(radiusService).toMatch(/alert|notifyDead|sendDeadAlert/i);
    });

    it('telegram.service.ts exists', () => {
      const telegramPath = path.join(SRC_ROOT, 'server', 'services', 'notifications', 'telegram.service.ts');
      expect(fs.existsSync(telegramPath)).toBe(true);
    });
  });

  // ─── 4. Financial Reconciliation ────────────────────────────────────────
  describe('Financial reconciliation cron job', () => {
    it('financial-reconciliation.ts exists', () => {
      const reconPath = path.join(SRC_ROOT, 'server', 'cron', 'financial-reconciliation.ts');
      expect(fs.existsSync(reconPath)).toBe(true);
    });

    it('reconciliation job is registered in jobs.ts', () => {
      const jobs = readSrc('server/cron/jobs.ts');
      expect(jobs).toMatch(/financial.reconciliation|financialReconciliation/i);
    });

    it('reconciliation job is registered in cron-runner.ts', () => {
      const cronRunner = readFile(path.join(ROOT, 'cron-runner.ts'));
      expect(cronRunner).toMatch(/financial.reconciliation|financialReconciliation/i);
    });

    it('reconciliation job is dispatched in cron route', () => {
      const cronRoute = readSrc('app/api/cron/route.ts');
      expect(cronRoute).toMatch(/financial.reconciliation|financialReconciliation|runFinancialReconciliation/i);
    });
  });

  // ─── 5. External Task Monitoring Endpoints ──────────────────────────────
  describe('External task monitoring endpoints', () => {
    it('stats endpoint exists', () => {
      const statsPath = path.join(SRC_ROOT, 'app', 'api', 'admin', 'external-tasks', 'stats', 'route.ts');
      expect(fs.existsSync(statsPath)).toBe(true);
    });

    it('failed endpoint exists', () => {
      const failedPath = path.join(SRC_ROOT, 'app', 'api', 'admin', 'external-tasks', 'failed', 'route.ts');
      expect(fs.existsSync(failedPath)).toBe(true);
    });

    it('retry endpoint exists', () => {
      const retryPath = path.join(SRC_ROOT, 'app', 'api', 'admin', 'external-tasks', 'retry', 'route.ts');
      expect(fs.existsSync(retryPath)).toBe(true);
    });

    it('stats endpoint uses requirePermission', () => {
      const statsPath = path.join(SRC_ROOT, 'app', 'api', 'admin', 'external-tasks', 'stats', 'route.ts');
      const content = readFile(statsPath);
      expect(content).toMatch(/requirePermission/);
    });
  });

  // ─── 6. External Task Processor Scheduling ──────────────────────────────
  describe('External task processor scheduling', () => {
    it('external_task_processor is in jobs.ts', () => {
      const jobs = readSrc('server/cron/jobs.ts');
      expect(jobs).toMatch(/external_task_processor/);
    });

    it('external_task_processor is in cron-runner.ts', () => {
      const cronRunner = readFile(path.join(ROOT, 'cron-runner.ts'));
      expect(cronRunner).toMatch(/external_task_processor/);
    });

    it('external_task_processor is dispatched in cron route', () => {
      const cronRoute = readSrc('app/api/cron/route.ts');
      expect(cronRoute).toMatch(/external_task_processor/);
    });
  });

  // ─── 7. Ledger Writes in Financial Transactions ─────────────────────────
  describe('Ledger writes in financial transactions', () => {
    it('agent deposit webhook creates ledger entry', () => {
      const webhook = readSrc('app/api/agent/deposit/webhook/route.ts');
      expect(webhook).toContain("export { POST } from '@/app/api/payment/webhook/route'");
      const general = readSrc('app/api/payment/webhook/route.ts');
      expect(general).toContain('await settleOrder(');
      const service = readSrc('server/services/payment/order-settlement.service.ts');
      expect(service).toContain('await handleAgentDeposit(');
      const deposit = service.slice(service.indexOf('async function handleAgentDeposit('));
      const start = deposit.indexOf('prisma.$transaction(async (tx)');
      const end = deposit.indexOf('return updatedAgent.balance;', start);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      const transaction = deposit.slice(start, end);
      expect(transaction).toContain('tx.agentDeposit.updateMany');
      expect(transaction).toContain("status: 'PENDING'");
      expect(transaction).toContain('markPaid.count === 0');
      expect(transaction).toContain('tx.agent.update');
      expect(transaction).toContain('tx.transaction.create');
    });

    it('admin agent deposit approval creates ledger entry', () => {
      const adminDeposits = readSrc('app/api/admin/agent-deposits/route.ts');
      expect(adminDeposits).toMatch(/transaction\.create|keuangan.*create/i);
    });

    it('referral reward credit creates ledger entry', () => {
      const referralRoute = readSrc('app/api/admin/referrals/[id]/route.ts');
      expect(referralRoute).toMatch(/transaction\.create|keuangan.*create/i);
    });

    it('auto-renewal balance deduction creates ledger entry', () => {
      const invoiceJobs = readSrc('server/cron/invoice-jobs.ts');
      expect(invoiceJobs).toContain('payRenewalFromWallet(tx, user, now)');
      const wallet = readSrc('server/finance/wallet-renewal.ts');
      expect(wallet).toContain('settleInvoice(tx,');
      expect(wallet).toContain('tx.transaction.create(');
      expect(wallet).toContain('amount: -amount');
    });
  });

  // ─── 8. Migration Baseline ──────────────────────────────────────────────
  describe('Prisma migration baseline', () => {
    it('preserves the independently qualified baseline and additive migration in order', () => {
      const entries = fs.readdirSync(MIGRATIONS_DIR, { withFileTypes: true });
      const dirs = entries.filter(e => e.isDirectory()).map(e => e.name);
      // The recorded order is from a fresh MariaDB deploy. JS lexical order puts
      // a digit before '_' and reverses two same-day historical migrations.
      const qualified = JSON.parse(readFile(path.join(ROOT, '../deploy/migrations-v24.json')));
      expect(Object.keys(qualified).slice(0, 2)).toEqual(['0_init', '20261213_p0_central_radius_and_templates']);
      expect(Object.keys(qualified)).toHaveLength(26);
      expect(Object.keys(qualified).slice(-14)).toEqual(['20261220001000_v24_topup_requests', '20261220002000_v24_network_inventory', '20261220003000_v24_voucher_code_history','20261220004000_v24_starlink_links','20261220005000_v24_voucher_pause','20261220006000_v24_topup_retry','20261220007000_agent_distribution','20261220008000_agent_cash','20261220009000_agent_credit','20261220010000_agent_profile_access','20261220011000_agent_settlement','20261220012000_agent_login','20261220013000_airmax_monitoring','20261222000100_radius_evidence']);
      expect(dirs.sort()).toEqual(Object.keys(qualified).sort());
      for (const dir of dirs) {
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, dir, 'migration.sql'));
        expect(createHash('sha256').update(sql).digest('hex')).toBe(qualified[dir]);
      }
      for (const dir of dirs) {
        expect(dir === '0_init' || /^\d{8,14}_[a-z0-9_]+$/.test(dir)).toBe(true);
        expect(fs.statSync(path.join(MIGRATIONS_DIR, dir, 'migration.sql')).size).toBeGreaterThan(0);
      }
      expect(readFile(path.join(MIGRATIONS_DIR, 'migration_lock.toml'))).toContain('provider = "mysql"');
    });

    it('0_init is the exact MariaDB-qualified SQL, not a fabricated migration', () => {
      const migrationFile = path.join(MIGRATIONS_DIR, '0_init', 'migration.sql');
      expect(fs.existsSync(migrationFile)).toBe(true);
      const content = fs.readFileSync(migrationFile);
      expect(createHash('sha256').update(content).digest('hex')).toBe('93a0d761b966b7ef0c40b0faedc1bd01edb8592908f5feccd3794a3afbb46b1c');
      expect(content.toString('utf8').match(/^CREATE TABLE /gm)).toHaveLength(149);
      expect(content.toString('utf8')).not.toMatch(/^\s*(DROP|TRUNCATE|DELETE|UPDATE)\s/im);
    });

    it('no archive directories inside migrations/', () => {
      const entries = fs.readdirSync(MIGRATIONS_DIR, { withFileTypes: true });
      const dirs = entries.filter(e => e.isDirectory()).map(e => e.name);
      expect(dirs).not.toContain('_archive_loose_sql');
      expect(dirs.every(d => !d.includes('archive'))).toBe(true);
    });
  });

  // ─── 9. Permission Corrections ──────────────────────────────────────────
  describe('Permission key corrections', () => {
    it('retired GenieACS WAN mutation is absent and network task retry still requires network.edit', () => {
      expect(fs.existsSync(path.join(SRC_ROOT, 'app/api/genieacs/devices/[deviceId]/wan/route.ts'))).toBe(false);
      const retry = readSrc('app/api/admin/external-tasks/retry/route.ts');
      expect(retry).toContain("requirePermission('network.edit')");
      expect(retry).toContain('if (!authCheck.authorized) return authCheck.response;');
    });

    it('retired destructive data-usage endpoint is absent and retention remains non-destructive', () => {
      expect(fs.existsSync(path.join(SRC_ROOT, 'app/api/admin/data-usage/route.ts'))).toBe(false);
      const retention = readSrc('server/services/radius/radacct-retention.ts');
      const prune = retention.slice(retention.indexOf('export async function pruneClosedRadacctHistory('));
      expect(prune).toContain('RETENTION_SUSPENDED_PENDING_REPLAY_SAFE_ARCHIVE');
      expect(prune).toContain('deletedCount: 0');
      expect(prune).not.toMatch(/deleteMany|DELETE FROM|truncate/i);
      const settings = readSrc('app/api/admin/settings/isolation/route.ts');
      expect(settings).toContain("requirePermission('settings.edit')");
    });
  });

  // ─── 10. Safe Error Handling ────────────────────────────────────────────
  describe('Safe error handling — no secret leakage', () => {
    it('auth route does not log OTPs', () => {
      // Check OTP-related routes for safe logging
      const authDir = path.join(SRC_ROOT, 'app', 'api', 'auth');
      if (fs.existsSync(authDir)) {
        const files: string[] = [];
        function walk(dir: string) {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const e of entries) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) walk(full);
            else if (e.name.endsWith('.ts')) files.push(full);
          }
        }
        walk(authDir);
        for (const f of files) {
          const content = readFile(f);
          // Should not console.log OTP values
          expect(content).not.toMatch(/console\.log.*otp|console\.log.*code.*\$\{/i);
        }
      }
    });
  });
});
