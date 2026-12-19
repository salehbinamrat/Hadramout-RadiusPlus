// The root command runs deterministic checks only. Database, device and VM tests are opt-in.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const node = process.execPath;
function files(dir) {
  const names = readdirSync(resolve(root,dir)).filter(n=>n.endsWith('.test.mjs')).sort();
  if (!names.length) throw new Error('No test files in ' + dir);
  return names.map(name => dir + '/' + name);
}
const env = {...process.env, TZ:'Asia/Aden', NEXT_TELEMETRY_DISABLED:'1'};
// Do not inherit connection details for local unit tests or target live services.
for (const key of ['DATABASE_URL','CRON_API_URL','CRON_SECRET','V24_DISPOSABLE_DB','V24_BENCHMARK']) delete env[key];
const failed = [];
function run(label, cwd, ...args) {
  console.log('\n[' + label + ']');
  const child = spawnSync(node,args,{cwd:resolve(root,cwd),stdio:'inherit',env});
  if (child.error || child.status !== 0) {
    failed.push(label);
    console.error(label, child.error?.message || child.signal || 'exit ' + child.status);
  }
}
run('Node','.', '--test', ...files('backend/tests'), ...files('frontend/scripts'), ...files('scripts'), ...files('scripts/phase5a'), ...files('mobile/scripts'));
run('Branding','.', 'frontend/scripts/check-hadramout-branding.mjs');
run('FreeRADIUS archive lab','backend','--conditions=react-server','--import','tsx','--test','tests/radiusplus-backup.lab.mjs');
run('TypeScript','backend','--import','tsx','--test',
  ...['starlink-diagnostics','voucher-list-row','voucher-design-validation','radtest-response',
      'session-export-policy','v24-runtime','first-period-quote','invoice-generate-day','cron-schedule',
      'timezone','hsgq-g02id'].map(f=>'tests/'+f+'.test.ts'));
run('Vitest','backend','node_modules/vitest/vitest.mjs','run','--dir','tests',
  ...['cron-timezone-hardening','phase7-database-hardening','phase8-production-hardening',
      'pppoe-external-integrity','radius-integrity','security-hardening','invoice-reminder-claim']
      .map(f=>'tests/'+f+'.test.ts'));
if (failed.length) {
  console.error('Failed groups: '+failed.join(', '));
  process.exitCode = 1;
} else console.log('All local groups passed. External integration checks are separate.');
