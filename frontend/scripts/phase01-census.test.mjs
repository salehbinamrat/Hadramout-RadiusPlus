// Run from the repository root with Node 24 and the frontend dependencies.
// This compares explicit exports and syntax sites. Runtime permissions, response
// fields, spread props and the number of rendered controls need separate tests.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const root = new URL('../../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const parse = file => ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
const verb = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const sorted = entries => [...entries].sort();

function handlers(source) {
  const names = [];
  for (const node of source.statements) {
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const e of node.exportClause.elements) if (!e.isTypeOnly) names.push(e.name.text);
    }
    if (!node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(node) && node.body) names.push(node.name?.text);
    if (ts.isVariableStatement(node)) names.push(...node.declarationList.declarations.map(d => d.name.getText()));
  }
  return names.filter(name => verb.test(name));
}

function matrix(name, heading, suffix) {
  const doc = read('docs/' + name + '-MATRIX-AR.md');
  const entries = new Map();
  assert.ok(doc.includes(heading), 'Missing inventory section in ' + name);
  const body = doc.slice(doc.indexOf(heading));
  for (const match of body.matchAll(/^\| \[`(\/[^\x60]+|\/)`\]\(\.\.\/([^)]+)\) \| (.+)$/gm)) {
    const [, path, link, rest] = match;
    const file = decodeURIComponent(link);
    if (!file.endsWith(suffix)) continue;
    assert.ok(!entries.has(path), 'Duplicate in ' + name + ': ' + path);
    const methods = [...rest.matchAll(/`([A-Z]+)`/g)].map(m => m[1]).filter(method => verb.test(method));
    entries.set(path, { file, methods: sorted(methods), actions: rest.split('|').slice(1, 4).map(Number) });
  }
  return entries;
}

test('every public API path, exported HTTP method and frontend page has the exact source link in the two matrices', t => {
  const api = matrix('API', '### ملاحظات الفهرس التاريخي', '/route.ts');
  const pages = matrix('OPTIONS', '## جرد الصفحات', '/page.tsx');
  const covered = { routes: new Set(), pages: new Set() };
  const verbs = {};
  const counts = {};
  const changed = [];
  const actions = ['onClick', 'onChange', 'onSubmit'];
  for (const app of ['backend', 'frontend']) {
    const folder = app + '/src/';
    const paths = readdirSync(new URL(folder, root), { recursive: true })
      .map(f => folder + f.replaceAll('\\', '/'))
      .filter(f => /\.tsx?$/.test(f) && !/\.(?:d|test|spec|stories)\.tsx?$|\/__tests__\//.test(f));
    if (app === 'backend') paths.push('backend/cron-runner.ts');
    for (const file of paths) {
      const source = parse(file);
      const path = '/' + file.split('/').slice(3, -1).filter(s => !s.startsWith('(')).join('/');
      const page = file.startsWith('frontend/src/app/') && /\/page\.tsx?$/.test(file);
      const route = file.startsWith(folder + 'app/api/') && /\/route\.tsx?$/.test(file);
      if (route || page) {
        const index = page ? pages : api;
        const entry = index.get(path);
        assert.equal(entry?.file, file, 'Check matrix URL and source link for ' + path);
        const group = page ? covered.pages : covered.routes;
        assert.ok(!group.has(path), 'Duplicate app path ' + path);
        group.add(path);
        if (route) {
          const methods = handlers(source);
          assert.ok(methods.length, 'Missing exported HTTP verbs for ' + path);
          assert.deepEqual(sorted(methods), entry.methods, 'Method drift ' + path);
          for (const m of methods) verbs[m] = (verbs[m] || 0) + 1;
        }
      }
      const area = page ? 'pages' : app;
      const c = counts[area] ??= { files: 0, functions: 0, button: 0, Button: 0, onClick: 0, onChange: 0, onSubmit: 0 };
      const before = actions.map(key => c[key]);
      c.files++;
      function visit(n) {
        if (ts.isFunctionLike(n) && n.body) c.functions++;
        if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
          const tag = n.tagName.getText();
          if (tag === 'button') c.button++;
          else if (tag.endsWith('Button')) c.Button++;
          for (const prop of n.attributes.properties) {
            if (ts.isJsxAttribute(prop) && actions.includes(prop.name.getText())) c[prop.name.getText()]++;
          }
        }
        ts.forEachChild(n, visit);
      }
      visit(source);
      if (page && actions.some((key, i) => c[key] - before[i] !== pages.get(path).actions[i])) changed.push(path);
    }
  }
  assert.deepEqual(sorted(covered.routes), sorted(api.keys()));
  assert.deepEqual(sorted(covered.pages), sorted(pages.keys()));
  t.diagnostic(JSON.stringify({ paths: api.size, pairs: Object.values(verbs).reduce((a,b) => a+b, 0), verbs,
    pages: pages.size, counts, changedPageEventCounts: sorted(changed) }));
});

function binding(source, name) {
  return source.statements.filter(ts.isVariableStatement).flatMap(n => [...n.declarationList.declarations])
    .find(d => d.name.getText() === name).initializer;
}

function definitions(source) {
  const jobs = new Map();
  for (const node of binding(source, 'CRON_JOB_DEFS').elements) {
    const field = name => node.properties.find(p => p.name.getText() === name)?.initializer;
    const type = field('type').text;
    assert.ok(type && !jobs.has(type), 'Duplicate command ' + type);
    const schedule = field('defaultSchedule').text;
    const enabled = field('defaultEnabled')?.getText() ?? 'true';
    assert.ok(schedule && ['true', 'false'].includes(enabled), type);
    jobs.set(type, { schedule, enabled });
  }
  return jobs;
}

const runner = parse('backend/cron-runner.ts');
test('runner, defaults, Arabic names and cron dispatcher agree; retired cleanup is not scheduled', t => {
  const defs = definitions(parse('backend/src/server/cron/jobs.ts'));
  assert.deepEqual(definitions(runner), defs);
  assert.equal(defs.get('auto_stop').enabled, 'false');
  assert.ok(!defs.has('radacct_retention'));
  const labels = binding(parse('frontend/src/lib/cron-display-ar.ts'), 'jobs');
  assert.deepEqual(sorted(labels.properties.map(p => p.name.getText())), sorted(defs.keys()));
  const dispatch = parse('backend/src/app/api/cron/route.ts');
  const cases = [];
  function visit(n) {
    if (ts.isSwitchStatement(n) && n.expression.getText() === 'jobType') {
      for (const clause of n.caseBlock.clauses) if (ts.isCaseClause(clause)) cases.push(clause.expression.text);
    }
    ts.forEachChild(n, visit);
  }
  visit(dispatch);
  assert.deepEqual(sorted(cases.filter(key => key !== 'radacct_retention')), sorted(defs.keys()));
  t.diagnostic(JSON.stringify({ registered: defs.size, dispatchCases: cases.length,
    unregistered: cases.filter(k => !defs.has(k)) }));
});

test('an explicit disable or unavailable schedule never falls back to an enabled default', async () => {
  // Compile only the runner selection function. No PM2, device, HTTP, DB or timer is started.
  const fn = runner.statements.find(n => ts.isFunctionDeclaration(n) && n.name.text === 'getEffectiveSchedule');
  const code = ts.transpileModule(fn.getText(), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let row = null;
  const prisma = { cronScheduleConfig: { findUnique: async () => { if (row instanceof Error) throw row; return row; } } };
  const schedule = runInNewContext('const CRON_JOB_DEFS = ' + binding(runner, 'CRON_JOB_DEFS').getText() +
    ';\n' + code + '\ngetEffectiveSchedule', { prisma });
  assert.equal((await schedule('radacct_retention')).enabled, false);
  assert.equal((await schedule('auto_stop')).enabled, false);
  assert.equal((await schedule('delivery_queue_flush')).enabled, true);
  row = { enabled: false, schedule: '5 3 * * *' };
  assert.equal((await schedule('delivery_queue_flush')).enabled, false);
  row = new Error('offline');
  await assert.rejects(schedule('delivery_queue_flush'));
});

test('compiled PM2 entry registers the effective schedules without starting a timer or sending a request', async () => {
  for (const path of ['deploy/ecosystem.config.js', 'frontend/vps-install/install-pm2.sh']) {
    assert.match(read(path), /script: 'backend\/node_modules\/tsx\/dist\/cli.mjs',\s*args: \['backend\/cron-runner.ts'\]/);
  }
  const overrides = {
    network_health_monitor: { schedule: '10 * * * *', enabled: false },
    olt_poll: { schedule: '15 * * * *', enabled: true },
  };
  const planned = [];
  let tick;
  const optionalModules = [];
  const deps = {
    'dotenv/config': {}, http: {},
    // Model a code rollback to a release without antenna supervision.
    'node:fs': { existsSync(path) { optionalModules.push(path); return false; } },
    'node:path': { join: (...parts) => parts.join('/') },
    'date-fns-tz': { formatInTimeZone: (_date, _tz, format) => format === 'xxx' ? '+03:00' : '2026-12-20 00:00' },
    'node-cron': { validate: () => true, schedule: (spec, cb) => {
      planned.push(spec);
      if (spec === overrides.olt_poll.schedule) tick = cb;
    } },
    '@prisma/client': { PrismaClient: class {
      company = { findFirst: async () => null };
      cronHistory = { updateMany: async () => ({ count: 0 }) };
      cronScheduleConfig = { findUnique: async ({ where }) => overrides[where.jobType] };
    } },
  };
  const { outputText } = ts.transpileModule(runner.text, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } });
  const errors = [];
  await runInNewContext(outputText, {
    __dirname: '/fixture/backend',
    exports: {}, require: name => { assert.ok(Object.hasOwn(deps, name), name); return deps[name]; },
    setInterval: () => {}, console: { log() {}, error: line => errors.push(line) },
    process: { argv: [], on() {}, exit: () => assert.fail('Unexpected exit'),
      env: { NODE_ENV: 'production', TZ: 'Asia/Aden', CRON_SECRET: 'isolated-fixture' } },
  });
  assert.deepEqual(errors, []);
  const expected = [];
  for (const [name, def] of definitions(runner)) {
    const row = overrides[name];
    if (row ? row.enabled : def.enabled === 'true') expected.push(row?.schedule ?? def.schedule);
  }
  assert.deepEqual(planned, expected);
  assert.deepEqual(optionalModules, ['/fixture/backend/src/server/antennas/supervisor.ts']);
  // A timer registered before the operator changed the schedule must not
  // acquire a lock or send a trigger using the old time.
  overrides.olt_poll.schedule = '30 * * * *';
  await tick();
  overrides.olt_poll = { enabled: false, schedule: '15 * * * *' };
  await tick();
  assert.deepEqual(errors, []);
});

test('restart catches up only due daily jobs using current local times and the effective opt-in', async () => {
  const names = ['getCompanyOffsetMs', 'runMissedCatchUpJobs'];
  const src = runner.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name.text))
    .map(n => n.getText()).join('\n');
  const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const plans = {
    invoice_generate: { enabled: true, schedule: '30 11 * * *' }, // later than the default 07:00
    auto_renewal: { enabled: true, schedule: '15 6 * * *' },
    auto_stop: { enabled: false, schedule: '0 5 * * *' },
    radius_reconciliation: { enabled: true, schedule: '0 6 * * 1' },
    financial_reconciliation: { enabled: true, schedule: '*/5 * * * *' },
  };
  const sent = [], errors = [];
  let local = '2026-12-20 06:15', done = null;
  const sweep = runInNewContext('const CRITICAL_DAILY_JOBS = ' + binding(runner, 'CRITICAL_DAILY_JOBS').getText() +
    ';\n' + js + '\nrunMissedCatchUpJobs', {
    companyTimezone: 'Asia/Aden',
    formatInTimeZone: (_date, _tz, format) => format === 'xxx' ? '+03:00' : local,
    console: { log() {}, error: msg => errors.push(msg) },
    getEffectiveSchedule: async key => plans[key],
    prisma: { cronHistory: { findFirst: async ({ where }) => where.jobType === done ? {} : null } },
    runJob: async (...args) => sent.push(args),
  });
  await sweep();
  assert.deepEqual(sent, [['auto_renewal', '15 6 * * *']]);
  done = 'auto_renewal';
  local = '2026-12-20 11:29';
  await sweep();
  assert.equal(sent.length, 1);
  local = '2026-12-20 11:30';
  await sweep();
  assert.deepEqual(sent[1], ['invoice_generate', '30 11 * * *']);
  assert.equal(sent.length, 2);
  assert.deepEqual(errors, []);
});
