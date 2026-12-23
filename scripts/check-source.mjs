// Read-only. Runs before installing dependencies and also on extracted source archives.
import {execFileSync} from 'node:child_process';
import {lstatSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = resolve(dirname(here), '..');
const apps = ['admin', 'agent', 'collector', 'customer', 'technician'];
const required = [
  'docs/RADIUSPLUS-CLOUD-GATEWAY-AR.md','scripts/radiusplus-gateway.py','scripts/radiusplus-gateway.test.mjs',
  'frontend/src/lib/cloud-gateway.ts','frontend/src/components/network/CloudGatewayPanel.tsx',
  'frontend/src/components/network/cloud-gateway.css','frontend/scripts/cloud-gateway.test.mjs',
  'scripts/radiusplus-publisher.sh','scripts/radiusplus-authorization.test.mjs','scripts/radiusplus-provision-lab.sh',
  'frontend/vps-install/radiusplus-authorization.sh','frontend/vps-install/radiusplus-supervisor.sh',
  'docs/RADIUSPLUS-FIRST-INSTALL-AR.md',
  'backend/src/app/api/network/starlink/route.ts','backend/src/lib/network/starlink-diagnostics.ts',
  'backend/src/lib/network/starlink-inventory.ts','frontend/src/app/admin/network/starlink/page.tsx',
  'backend/tests/radiusplus-monitoring.test.mjs','backend/tests/radiusplus-backup.lab.mjs',
  'backend/tests/payment-concurrency-db.test.ts','frontend/scripts/starlink-browser.mjs',
  'frontend/public/android-template/gradle-wrapper.jar','frontend/public/pwa/apple-touch-icon.png',
  'frontend/public/pwa/icon-192.png','frontend/public/pwa/icon-512.png',
  'scripts/next-server-version.mjs','scripts/publish-approved-release.mjs','scripts/publish-approved-release.test.mjs',
  'scripts/publisher-repository.mjs','scripts/prepare-publisher-release.mjs',
  'scripts/verify-publisher-release.mjs','scripts/verify-publisher-release.test.mjs',
  'docs/RADIUSPLUS-APPROVAL-AR.md','docs/RADIUSPLUS-STARLINK-AUDIT-AR.md',
  'mobile/shared_ui/lib/src/yemen_phone.dart',
  'VERSION', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'README.md', 'INSTALLATION_GUIDE.md', 'UPGRADE_GUIDE.md', 'ROLLBACK_GUIDE.md',
  'packages/shared-types/package.json', 'packages/shared-types/src/index.ts',
  'deploy/nginx/uploads.inc', 'deploy/fix-nginx-uploads.sh',
  'deploy/migrations-v24.json', 'deploy/check-migration-history.mjs', 'deploy/ecosystem.config.js',
  'deploy/mikrotik-hotspot-login/login.html', 'scripts/test-local.mjs', 'scripts/sync-readme-changelog.mjs',
  'scripts/check-source.mjs', 'scripts/source-completeness.test.mjs', 'CHANGELOG.md',
  'backend/prisma/seeds/isolation-template-defaults.ts', 'backend/prisma/seeds/README.md',
  'backend/src/server/update-source.ts', 'backend/src/server/server-update-policy.ts',
  'backend/package.json', 'backend/.env.example', 'backend/src/app/api/health/route.ts',
  'backend/cron-runner.ts', 'backend/wa-service.js', 'backend/scripts/postbuild.js',
  'backend/prisma/schema.prisma', 'backend/prisma/seeds/seed-all.ts', 'backend/prisma/seeds/permissions.ts',
  'backend/freeradius-config/clients.conf', 'backend/freeradius-config/sites-enabled/default',
  'backend/freeradius-config/mods-available/sql', 'backend/freeradius-config/mods-available/rest',
  'packages/shared-types/src/map-defaults.ts', 'backend/src/app/api/settings/map/route.ts',
  'backend/src/server/services/radius/voucher-import.ts', 'backend/tests/voucher-import.test.mjs',
  'backend/tests/voucher-import-mariadb.lab.ts', 'backend/tests/map-settings.test.mjs',
  'backend/tests/v243-subscribers.test.mjs', 'backend/tests/bootstrap-mariadb.lab.ts',
  'frontend/package.json', 'frontend/.env.example', 'frontend/src/app/layout.tsx', 'frontend/src/app/globals.css',
  'frontend/scripts/postbuild.js', 'frontend/src/lib/hotspot-login-template.ts',
  'frontend/src/lib/invoice-print.ts', 'frontend/src/lib/voucher-print.ts', 'frontend/src/lib/bluetooth-printer.ts',
  'mobile/shared_ui/test/golden_test.dart', 'mobile/shared_ui/test/shared_ui_test.dart',
  'mobile/shared_ui/test/goldens/arabic_light.png', 'mobile/shared_ui/test/goldens/arabic_dark.png',
  'mobile/shared_ui/pubspec.yaml', 'mobile/shared_ui/lib/salfanet_shared_ui.dart',
  ...['bootstrap.sh', 'request.sh', 'journal.mjs', 'verify-deployment.sh', 'verify-recovery.sh',
    'verify-approval.mjs', 'verify-bootstrap.mjs', 'failure-recover.sh', 'http-health.sh',
    'db-backup-verify.sh', 'swap-dirs.sh', 'copy-install-config.sh', 'check-install-tree.sh',
    'hadramout-update.service', 'hadramout-update-failure-recover.service',
    'hadramout-update-recover.service', 'hadramout-update-verify@.service',
    'systemd-request-test.sh', 'systemd-boot-swap-test.sh']
    .map(name => 'frontend/vps-install/safe-update/' + name),
  'backend/src/server/update-readiness.ts', 'backend/src/server/server-update.ts',
  'frontend/src/components/admin/ServerUpdatePanel.tsx', 'frontend/src/lib/server-update-panel-status.ts',
  'scripts/radiusplus-switch-plan.mjs', 'scripts/radiusplus-switch-plan.test.mjs', 'scripts/radiusplus-maintenance-db-lab.sh',
  'scripts/radiusplus-ci-summary.mjs', 'scripts/radiusplus-ci-summary.test.mjs', 'scripts/radiusplus-switch-lab.sh',
  'frontend/scripts/tunnel-browser.mjs',
  'backend/tests/network-overview.test.mjs', 'frontend/src/lib/vpn-overview.ts',
  'frontend/vps-install/hadramout-tunnel.py', 'frontend/vps-install/install-tunnel-helper.sh',
  'frontend/vps-install/hadramout-nas-sync.py', 'frontend/vps-install/install-nas-sync.sh',
  ...['tunnel-settings','tunnel-status','vpn-directory','radius-endpoint'].map(name => 'backend/src/server/network/' + name + '.ts'),
  ...['admin/cloudflare-tunnel','network/vpn-server','network/vpn-client','network/vps-wg-peer','network/vps-l2tp-info']
    .map(name => 'backend/src/app/api/' + name + '/route.ts'),
  ...['settings/cloudflare-tunnel','network/vpn-server','network/vpn-client']
    .map(name => 'frontend/src/app/admin/' + name + '/page.tsx'),
  'frontend/vps-install/security-policy.py', 'scripts/rp01-security.test.sh',
  'backend/tests/radiusplus-panel.test.mjs', 'frontend/vps-install/safe-update/host-readiness.sh',
  ...['install-radiusplus-debian', 'vps-installer-debian', 'vps-installer', 'common', 'install-nodejs', 'install-app', 'install-pm2', 'pm2-readiness',
    'install-freeradius', 'install-nginx', 'install-redis', 'debian/install-system',
    'install-security', 'debian/install-mariadb', 'debian/install-security', 'safe-update/worker', 'safe-update/check-origin']
    .map(name => 'frontend/vps-install/' + name + '.sh'),
];
export function inspectSource(base = root, tracked = null) {
  const problems = [];
  const files = new Set(required);
  function read(file) {
    files.add(file);
    try { return readFileSync(join(base, file), 'utf8').replace(/^\uFEFF/, ''); }
    catch { return ''; }
  }
  function json(file) {
    try { return JSON.parse(read(file)); }
    catch { problems.push('تعذّر قراءة ' + file); return {}; }
  }
  const version = read('VERSION').trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) problems.push('رقم الإصدار غير صالح');
  for (const path of ['package.json','backend/package.json','frontend/package.json','packages/shared-types/package.json']) {
    if (json(path)?.version !== version) problems.push('اختلاف الإصدار في ' + path);
  }
  for (const name of Object.keys(json('deploy/migrations-v24.json') ?? {})) {
    files.add('backend/prisma/migrations/' + name + '/migration.sql');
  }
  for (const match of read('backend/prisma/seeds/seed-all.ts').matchAll(/from ['"]\.\/(\w[\w-]*)['"]/g)) {
    files.add('backend/prisma/seeds/' + match[1] + '.ts');
  }
  for (const app of apps) {
    const dir = 'mobile/' + app + '_app/';
    const spec = read(dir + 'pubspec.yaml');
    if (spec.match(/^version:\s*([\d.]+)\+\d+\s*$/m)?.[1] !== version) problems.push('اختلاف إصدار ' + dir);
    if (!/^\s*path:\s*\.\.\/shared_ui\s*$/m.test(spec)) problems.push('الربط بالمكتبة المشتركة مفقود في ' + dir);
    for (const file of ['pubspec.lock','lib/main.dart','android/app/build.gradle.kts',
      'android/app/src/main/AndroidManifest.xml','android/gradle/wrapper/gradle-wrapper.properties',
      'assets/fonts/OFL-Cairo.txt','assets/fonts/Cairo-Regular.ttf','assets/fonts/Cairo-Bold.ttf']) files.add(dir + file);
    for (const m of spec.matchAll(/^\s*-\s+(?:asset:\s*)?(assets\/[\w./-]+\.[\w]+)\s*$/gm)) files.add(dir + m[1]);
  }
  for (const file of files) {
    const stat = lstatSync(join(base, file), {throwIfNoEntry:false});
    if (!stat?.isFile() || !stat.size) problems.push('الملف مفقود أو فارغ ' + file);
    else if (tracked && !tracked.has(file)) problems.push('ملف غير متتبّع ' + file);
  }
  return {version, count:files.size, problems};
}

if (process.argv[1] && resolve(process.argv[1]) === here) {
  const tracked = process.argv.includes('--tracked')
    ? new Set(execFileSync('git', ['ls-files', '--cached', '-z'], {cwd:root,encoding:'utf8'}).split('\0')) : null;
  const {version, count, problems} = inspectSource(root, tracked);
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
  } else {
    execFileSync(process.execPath, [join(root, 'deploy/check-migration-history.mjs'), 'files'], {cwd: root, stdio:'inherit'});
    console.log('اكتمل فحص ' + count + ' ملفًا أساسيًا للإصدار ' + version + ' وتطبيقات الجوال الخمسة.');
  }
}
