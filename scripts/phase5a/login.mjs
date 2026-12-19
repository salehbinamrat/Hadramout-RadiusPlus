// Disposable Debian guest. Seed before reboot, verify through the guest's
// Nginx after reboot. The app performs its own login and issues the session.
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { hostname, networkInterfaces } from 'node:os';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';

const root = '/var/lib/phase5a';
const fixture = root + '/login-fixture.json';
const evidence = root + '/evidence/login.json';
const origin = 'http://127.0.0.1';
const mode = process.argv[2];
const statusCodes = {};
let stage = 'lab guard';

function check(condition) {
  if (!condition) throw new Error('Lab check failed');
}

function guard() {
  process.umask(0o077);
  check(['seed', 'check'].includes(mode) && process.getuid() === 0 && hostname() === 'radiusplus-5a');
  const marker = lstatSync('/run/phase5a-lab');
  check(marker.uid === 0 && (marker.isFile() || marker.isDirectory()));
  const url = new URL(process.env.DATABASE_URL);
  check(url.protocol === 'mysql:' && ['127.0.0.1', 'localhost'].includes(url.hostname));
  check((!url.port || url.port === '3306') && url.pathname === '/phase5_live' && !url.hash);
  for (const [key, value] of url.searchParams) {
    check(['connection_limit', 'pool_timeout', 'connect_timeout'].includes(key) && /^\d+$/.test(value));
  }
  check(!existsSync(evidence));
  return url.href;
}

function bootId() {
  const value = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  check(/^[a-f0-9-]{36}$/.test(value));
  return value;
}

async function seed(db, bcrypt) {
  stage = 'seed';
  check(!existsSync(fixture));
  const id = randomUUID();
  const username = 'phase5a-' + randomBytes(10).toString('hex');
  const password = randomBytes(32).toString('base64url');
  const hash = await bcrypt.hash(password, 12);
  // Only this test account receives a permission. No existing role, account,
  // or router is changed. An empty synthetic network keeps dashboard reads local.
  await db.adminUser.create({
    data: {
      id, username, name: 'Phase 5A fixture', role: 'VIEWER', password: hash,
      collectorRouterIds: ['phase5a-' + id],
      userPermissions: {
        create: {
          permission: {
            connectOrCreate: {
              where: { key: 'dashboard.view' },
              create: { key: 'dashboard.view', name: 'View Dashboard', category: 'DASHBOARD' },
            },
          },
        },
      },
    },
    select: { id: true },
  });
  // Only the root-owned guest state, outside the exported evidence directory,
  // survives the reboot. Never put credentials in process arguments or output.
  writeFileSync(fixture, JSON.stringify({ id, username, password, boot: bootId() }),
    { flag: 'wx', mode: 0o600 });
}

function request(jar, path, body) {
  stage = path;
  const args = [
    '--disable', '--noproxy', '*', '--proto', '=http', '--silent', '--max-time', '60',
    '--cookie', jar, '--cookie-jar', jar, '--write-out', '\n%{http_code}\n%header{server}',
  ];
  if (body) {
    const form = body instanceof URLSearchParams;
    args.push('--header', 'Origin: ' + origin,
      '--header', 'Content-Type: ' + (form ? 'application/x-www-form-urlencoded' : 'application/json'),
      '--data-binary', '@-');
  }
  // No redirect following. Only a fresh cookie jar managed by curl for this
  // origin is used. Responses and the jar are never part of the evidence.
  const response = execFileSync('/usr/bin/curl', [...args, origin + path], {
    encoding: 'utf8', env: { LC_ALL: 'C' }, maxBuffer: 4 * 1024 * 1024,
    input: body instanceof URLSearchParams ? body.toString() : JSON.stringify(body),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = response.split('\n');
  const server = lines.pop();
  const status = Number(lines.pop());
  statusCodes[path] = status;
  check(status === 200 && /^nginx(?:$|\/)/i.test(server));
  const text = lines.join('\n');
  if (path.startsWith('/api/')) return JSON.parse(text);
  check(text.includes('<html') && text.includes('/_next/static/'));
}

async function verify(db) {
  stage = 'reboot and local environment';
  const file = lstatSync(fixture);
  check(file.uid === 0 && file.isFile() && (file.mode & 0o777) === 0o600);
  const { id, username, password, boot } = JSON.parse(readFileSync(fixture, 'utf8'));
  check(boot && boot !== bootId() && username.startsWith('phase5a-'));
  const loopbackOnly = Object.values(networkInterfaces()).flat().every(net => net.internal);
  check(loopbackOnly);
  const account = await db.adminUser.findUnique({
    where: { id }, select: { username: true, role: true, isActive: true },
  });
  check(account?.username === username && account.role === 'VIEWER' && account.isActive);
  const temp = mkdtempSync('/run/phase5a-login-');
  try {
    const jar = temp + '/cookies';
    writeFileSync(jar, '', { mode: 0o600, flag: 'wx' });
    const visit = (path, body) => request(jar, path, body);
    visit('/admin/login');
    check(visit('/api/admin/auth/pre-login', { username, password }).requires2FA === false);
    check(visit('/api/auth/providers').credentials?.type === 'credentials');
    const csrf = () => {
      const value = visit('/api/auth/csrf').csrfToken;
      check(typeof value === 'string' && value.length > 0);
      return value;
    };
    const login = visit('/api/auth/callback/credentials', new URLSearchParams({
      username, password, csrfToken: csrf(), callbackUrl: origin + '/admin', json: 'true',
    }));
    check(login.url === origin + '/admin');
    const session = visit('/api/auth/session');
    check(session.user?.id === id && session.user.role === 'VIEWER');
    visit('/admin');
    const dashboard = visit('/api/dashboard/stats');
    check(dashboard.success === true && dashboard.scope?.role === 'VIEWER' &&
      dashboard.scope.isGlobal === false && dashboard.stats?.totalPppoeUsers === 0);
    stage = 'database login record';
    const user = await db.adminUser.findUnique({ where: { id }, select: { lastLogin: true } });
    check(user?.lastLogin instanceof Date);
    const logout = visit('/api/auth/signout', new URLSearchParams({
      csrfToken: csrf(), callbackUrl: origin + '/admin/login', json: 'true',
    }));
    check(logout.url === origin + '/admin/login' && !visit('/api/auth/session').user);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  stage = 'fixture cleanup';
  const result = await db.adminUser.updateMany({
    where: { id, username, role: 'VIEWER', isActive: true }, data: { isActive: false },
  });
  check(result.count === 1);
  rmSync(fixture);
  writeFileSync(evidence, JSON.stringify({
    ok: true, loopbackOnly, rebooted: true, nginx: true, role: 'VIEWER',
    loginRecorded: true, scopedDashboard: true, signedOut: true, fixtureDisabled: true,
    statusCodes,
  }) + '\n', { flag: 'wx', mode: 0o600 });
}

async function run() {
  const datasourceUrl = guard();
  stage = 'dependencies';
  const require = createRequire(new URL('../../backend/package.json', import.meta.url));
  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcryptjs');
  const db = new PrismaClient({ datasourceUrl, log: [] });
  try {
    stage = 'migrated database';
    const [current] = await db.$queryRaw`SELECT DATABASE() AS dbName`;
    check(current?.dbName === 'phase5_live');
    const migrations = await db.$queryRaw`SELECT migration_name FROM _prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL LIMIT 1`;
    check(migrations.length === 1);
    mkdirSync(root + '/evidence', { recursive: true, mode: 0o700 });
    if (mode === 'seed') await seed(db, bcrypt);
    else await verify(db);
  } finally {
    await db.$disconnect();
  }
}

run().then(() => console.log('PASS phase5a login ' + mode)).catch(() => {
  // Driver and HTTP errors can include connection details. Log only safe stages.
  console.error('FAIL phase5a login at ' + stage, statusCodes[stage] || '');
  process.exitCode = 1;
});
