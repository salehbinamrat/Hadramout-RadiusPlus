// Select a test in the disposable Debian fixture. This is never an update
// authorization. Only the signed release policy can authorize a controlled expansion.
// Normal updates still require unchanged protected paths.
import { protectedPaths, routineUpgrade } from '../backend/src/server/update-readiness.ts';

// The manual top-up retry schema commit pins file contents, modes and the reviewed schema.
// Any further change to protected files needs a separate migration plan.
const schemaRevision = 'd2be8bdd991988592dbe2d60f2495e73df95bc92';
const expected = [
  'backend/prisma/migrations/20261219003000_v24_voucher_batches_and_numbers/migration.sql',
  'backend/prisma/migrations/20261219004000_v24_session_reads_and_invoice_terms/migration.sql',
  'backend/prisma/migrations/20261219004500_v24_preserve_closed_session_start/migration.sql',
  'backend/prisma/migrations/20261220001000_v24_topup_requests/migration.sql',
  'backend/prisma/migrations/20261220002000_v24_network_inventory/migration.sql',
  'backend/prisma/migrations/20261220003000_v24_voucher_code_history/migration.sql',
  'backend/prisma/migrations/20261220004000_v24_starlink_links/migration.sql',
  'backend/prisma/migrations/20261220005000_v24_voucher_pause/migration.sql',
  'backend/prisma/migrations/20261220006000_v24_topup_retry/migration.sql',
  'backend/prisma/schema.prisma',
  'deploy/check-migration-history.mjs',
  'deploy/migrations-v24.json',
];

// The upload migration has a separate, disposable rehearsal. Pin the
// entire protected tree plus the exact gateway inputs, not just four names.
// Nothing here changes routineUpgrade or gives the panel permission to run it.
const uploadRevision = 'ec9c1a74bfb5a3c9e72560ab4b80047035ba3cb9';
const uploadChanges = [
  'frontend/vps-install/safe-update/debian-runtime-test.sh',
  'frontend/vps-install/safe-update/host-readiness-test.sh',
  'frontend/vps-install/safe-update/host-readiness.sh',
  'frontend/vps-install/safe-update/nginx-fixture-test.sh',
];
const gatewayInputs = [
  'backend/tests/attachment-proxy-runtime-fixture.mjs', 'deploy/fix-nginx-uploads.sh',
  'deploy/nginx', 'deploy/nginx-salfanet.conf', 'deploy/salfanet-subdomains.conf',
  'frontend/production/nginx-salfanet-radius.conf', 'frontend/vps-install/install-nginx.sh',
];

// Separate populated-database rehearsal for the distribution migration.
const distributionRevision = '1bbaa0b63bca762080a2e65ca1f54af89ded9f0d';
const distributionInputs = [
  'backend/prisma/migrations/20261220007000_agent_distribution/migration.sql',
  ...expected.slice(-3),
];

const cashRevision = 'b7741fad7f18b479f7652cf2acbf354a3150e635';
const cashInputs = [
  'backend/prisma/migrations/20261220008000_agent_cash/migration.sql',
  ...expected.slice(-3),
];

const creditRevision = '5f556b488ae66ecd652ec667bd70ff8c274c0efe';
const creditInputs = [
  'backend/prisma/migrations/20261220009000_agent_credit/migration.sql',
  ...expected.slice(-3),
];

const profileRevision = '0c69c86b51fd50a9460c1e0e7e7a2e4f08abd450';
const profileInputs = [
  'backend/prisma/migrations/20261220010000_agent_profile_access/migration.sql',
  ...expected.slice(-3),
];

const settlementRevision = '56b1d133217282a1f5d2d5fece6bc3386af3c733';
const settlementInputs = [
  'backend/prisma/migrations/20261220011000_agent_settlement/migration.sql',
  ...expected.slice(-3),
];

const loginRevision = '11e4043c9e985b92dc12839aa7002684101f3fa2';
const loginInputs = [
  'backend/prisma/migrations/20261220012000_agent_login/migration.sql',
  ...expected.slice(-3),
];

const wirelessRevision = 'c60217cb4ab1e3c437b05f38158b51ee8b970810';
const wirelessInputs = [
  'backend/prisma/migrations/20261220013000_airmax_monitoring/migration.sql',
  'backend/prisma/schema.prisma',
  'backend/prisma/seeds/permissions.ts',
  'deploy/check-migration-history.mjs',
  'deploy/migrations-v24.json',
];

// Qualify the separately installed supervisor in the disposable lab only.
// Pin every changed privileged path and re-run the earlier migration chain.
const maintenanceSupervisor='d02a6e151296b0f60131f7db7a51be4d70ae8590';
const supervisorInputs=[
  'backend/src/server/server-update-policy.ts',
  ...['db-backup-verify.sh','request.sh','verify-approval.mjs','verify-deployment.sh',
      'verify-recovery.sh','worker.sh'].map(file=>'frontend/vps-install/safe-update/'+file),
];

// This pair is a lab-only qualification of the default FreeRADIUS site.
// Do not treat a site change as a routine application switch.
const radiusRevision = 'e005b0a8f365d3b8843a94fd6dd974e611f400f3';
const radiusInputs = [
  'backend/freeradius-config/sites-available/default',
  'backend/freeradius-config/sites-enabled/default',
];

// This fixture must rehearse both the 25 → 26 database step and the new
// site/REST pair. It deliberately does not extend the signed panel policy.
const centralRevision = '5a81613cc5ce4bf85342a9d85280bbefc8954b2c';
// Additional lab-only revision. Qualify both site copies as a single change.
const sessionRevision = '82c7918e98fdb895c14882d3851d5a4735e7d07e';
const evidenceMigration = 'backend/prisma/migrations/20261222000100_radius_evidence/migration.sql';
const centralInputs = [
  'backend/freeradius-config/mods-available/rest',
  'backend/freeradius-config/mods-enabled/rest',
  ...radiusInputs, evidenceMigration, ...expected.slice(-3),
];

// Lab-only RP-01 rehearsal. Bind the removal of automatic UFW grants to the
// exact executable blob, independent of whether the branch is squash-merged.
const nginxInstaller = 'frontend/vps-install/install-nginx.sh';
const installerEntry = '100755 blob 9dd22920f1f6a64d70058d56ec5b310bbc915045\t' + nginxInstaller + '\0';

export function switchPlan(git, baseline, target) {
  if (routineUpgrade(git, baseline, target)) return 'routine';
  const changed = git(['diff', '--name-only', '--no-renames', '-z', baseline, target, '--', ...protectedPaths]);
  const protectedAndGateway=[...protectedPaths,...gatewayInputs];
  if (changed.split('\0').some(path => path.startsWith('backend/freeradius-config/'))) {
    const diff = (a,b) => git(['diff','--name-only','--no-renames','-z',a,b,'--',...protectedAndGateway]);
    if (changed.split('\0').includes(evidenceMigration)) {
      const afterCentral = diff(centralRevision,target);
      // Only the mode-pinned RP-01 installer may accompany the complete site pair.
      const rp01 = afterCentral === [...radiusInputs, nginxInstaller].join('\0')+'\0' &&
        git(['ls-tree', '-z', target, '--', nginxInstaller]) === installerEntry;
      if (git(['merge-base',radiusRevision,centralRevision]).trim() === radiusRevision &&
          git(['merge-base',centralRevision,target]).trim() === centralRevision &&
          diff(radiusRevision,centralRevision) === centralInputs.join('\0')+'\0' &&
          (afterCentral === '' || (
            (afterCentral === radiusInputs.join('\0')+'\0' || rp01) &&
            git(['merge-base',centralRevision,sessionRevision]).trim() === centralRevision &&
            git(['merge-base',sessionRevision,target]).trim() === sessionRevision &&
            diff(centralRevision,sessionRevision) === radiusInputs.join('\0')+'\0' &&
            diff(sessionRevision,target) === (rp01 ? nginxInstaller+'\0' : '')
          )) &&
          switchPlan(git,baseline,radiusRevision) === 'maintenance-9-to-25-uploads-radius') {
        return rp01 ? 'maintenance-9-to-26-uploads-radius-rp01' : 'maintenance-9-to-26-uploads-radius';
      }
      throw new Error('Requires separate maintenance qualification');
    }
    const later = diff(radiusRevision, target);
    const rp01 = later === nginxInstaller + '\0' &&
      git(['ls-tree', '-z', target, '--', nginxInstaller]) === installerEntry;
    if ((later === '' || rp01) &&
        git(['merge-base',maintenanceSupervisor,radiusRevision]).trim() === maintenanceSupervisor &&
        git(['merge-base',radiusRevision,target]).trim() === radiusRevision &&
        diff(maintenanceSupervisor,radiusRevision) === radiusInputs.join('\0')+'\0' &&
        switchPlan(git,baseline,maintenanceSupervisor) === 'maintenance-9-to-25-uploads') {
      return rp01 ? 'maintenance-9-to-25-uploads-radius-rp01' : 'maintenance-9-to-25-uploads-radius';
    }
    throw new Error('Requires separate maintenance qualification');
  }
  if (changed.includes('backend/src/server/server-update-policy.ts\0') &&
      git(['merge-base',wirelessRevision,maintenanceSupervisor]).trim()===wirelessRevision &&
      git(['merge-base',maintenanceSupervisor,target]).trim()===maintenanceSupervisor &&
      git(['diff','--name-only','--no-renames','-z',wirelessRevision,maintenanceSupervisor,'--',...protectedAndGateway])===supervisorInputs.join('\0')+'\0' &&
      git(['diff','--name-only','--no-renames','-z',maintenanceSupervisor,target,'--',...protectedAndGateway])==='' &&
      switchPlan(git,baseline,wirelessRevision)==='maintenance-9-to-25-uploads') return 'maintenance-9-to-25-uploads';
  if (changed === [...expected.slice(0,-3), distributionInputs[0], cashInputs[0], creditInputs[0], profileInputs[0], settlementInputs[0], loginInputs[0], ...wirelessInputs, ...uploadChanges].join('\0') + '\0' &&
      git(['merge-base',loginRevision,wirelessRevision]).trim() === loginRevision &&
      git(['merge-base',wirelessRevision,target]).trim() === wirelessRevision &&
      git(['diff','--name-only','--no-renames','-z',loginRevision,wirelessRevision,'--',...protectedPaths,...gatewayInputs]) === wirelessInputs.join('\0') + '\0' &&
      git(['diff','--name-only','--no-renames','-z',wirelessRevision,target,'--',...protectedPaths,...gatewayInputs]) === '' &&
      switchPlan(git,baseline,loginRevision) === 'maintenance-9-to-24-uploads') {
    return 'maintenance-9-to-25-uploads';
  }
  if (changed === [...expected.slice(0,-3), distributionInputs[0], cashInputs[0], creditInputs[0], profileInputs[0], settlementInputs[0], ...loginInputs, ...uploadChanges].join('\0') + '\0' &&
      git(['merge-base', settlementRevision, loginRevision]).trim() === settlementRevision &&
      git(['merge-base', loginRevision, target]).trim() === loginRevision &&
      git(['diff', '--name-only', '--no-renames', '-z', settlementRevision, loginRevision, '--', ...protectedPaths, ...gatewayInputs])
        === loginInputs.join('\0') + '\0' &&
      git(['diff', '--name-only', '--no-renames', '-z', loginRevision, target, '--', ...protectedPaths, ...gatewayInputs]) === '' &&
      switchPlan(git, baseline, settlementRevision) === 'maintenance-9-to-23-uploads') {
    return 'maintenance-9-to-24-uploads';
  }
  if (changed === [...expected.slice(0,-3), distributionInputs[0], cashInputs[0], creditInputs[0], profileInputs[0], ...settlementInputs, ...uploadChanges].join('\0') + '\0' &&
      git(['merge-base', profileRevision, settlementRevision]).trim() === profileRevision &&
      git(['merge-base', settlementRevision, target]).trim() === settlementRevision &&
      git(['diff', '--name-only', '--no-renames', '-z', profileRevision, settlementRevision, '--', ...protectedPaths, ...gatewayInputs])
        === settlementInputs.join('\0') + '\0' &&
      git(['diff', '--name-only', '--no-renames', '-z', settlementRevision, target, '--', ...protectedPaths, ...gatewayInputs]) === '' &&
      switchPlan(git, baseline, profileRevision) === 'maintenance-9-to-22-uploads') {
    return 'maintenance-9-to-23-uploads';
  }
  if (changed === [...expected.slice(0,-3), distributionInputs[0], cashInputs[0], creditInputs[0], ...profileInputs, ...uploadChanges].join('\0') + '\0' &&
      git(['merge-base', creditRevision, profileRevision]).trim() === creditRevision &&
      git(['merge-base', profileRevision, target]).trim() === profileRevision &&
      git(['diff', '--name-only', '--no-renames', '-z', creditRevision, profileRevision, '--', ...protectedPaths, ...gatewayInputs])
        === profileInputs.join('\0') + '\0' &&
      git(['diff', '--name-only', '--no-renames', '-z', profileRevision, target, '--', ...protectedPaths, ...gatewayInputs]) === '' &&
      switchPlan(git, baseline, creditRevision) === 'maintenance-9-to-21-uploads') {
    return 'maintenance-9-to-22-uploads';
  }
  if (changed === [...expected.slice(0,-3), distributionInputs[0], cashInputs[0], ...creditInputs, ...uploadChanges].join('\0') + '\0' &&
      git(['merge-base', cashRevision, creditRevision]).trim() === cashRevision &&
      git(['merge-base', creditRevision, target]).trim() === creditRevision &&
      git(['diff', '--name-only', '--no-renames', '-z', cashRevision, creditRevision, '--', ...protectedPaths, ...gatewayInputs])
        === creditInputs.join('\0') + '\0' &&
      git(['diff', '--name-only', '--no-renames', '-z', creditRevision, target, '--', ...protectedPaths, ...gatewayInputs]) === '' &&
      switchPlan(git, baseline, cashRevision) === 'maintenance-9-to-20-uploads') {
    return 'maintenance-9-to-21-uploads';
  }
  if (changed === [...expected.slice(0,-3), distributionInputs[0], ...cashInputs, ...uploadChanges].join('\0') + '\0' &&
      git(['merge-base', distributionRevision, cashRevision]).trim() === distributionRevision &&
      git(['merge-base', cashRevision, target]).trim() === cashRevision &&
      git(['diff', '--name-only', '--no-renames', '-z', distributionRevision, cashRevision, '--', ...protectedPaths, ...gatewayInputs])
        === cashInputs.join('\0') + '\0' &&
      git(['diff', '--name-only', '--no-renames', '-z', cashRevision, target, '--', ...protectedPaths, ...gatewayInputs]) === '' &&
      switchPlan(git, baseline, distributionRevision) === 'maintenance-9-to-19-uploads') {
    return 'maintenance-9-to-20-uploads';
  }
  if (changed === [...expected.slice(0, -3), ...distributionInputs, ...uploadChanges].join('\0') + '\0' &&
      git(['merge-base', uploadRevision, distributionRevision]).trim() === uploadRevision &&
      git(['merge-base', distributionRevision, target]).trim() === distributionRevision &&
      git(['diff', '--name-only', '--no-renames', '-z', uploadRevision, distributionRevision, '--', ...protectedPaths, ...gatewayInputs])
        === distributionInputs.join('\0') + '\0' &&
      git(['diff', '--name-only', '--no-renames', '-z', distributionRevision, target, '--', ...protectedPaths, ...gatewayInputs]) === '' &&
      switchPlan(git, baseline, uploadRevision) === 'maintenance-9-to-18-uploads') {
    return 'maintenance-9-to-19-uploads';
  }
  if (changed === [...expected, ...uploadChanges].join('\0') + '\0' &&
      git(['merge-base', schemaRevision, uploadRevision]).trim() === schemaRevision &&
      git(['merge-base', uploadRevision, target]).trim() === uploadRevision &&
      git(['diff', '--name-only', '--no-renames', '-z', schemaRevision, uploadRevision, '--', ...protectedPaths])
        === uploadChanges.join('\0') + '\0' &&
      git(['diff', '--name-only', '--no-renames', '-z', uploadRevision, target, '--', ...protectedPaths, ...gatewayInputs]) === '') {
    return 'maintenance-9-to-18-uploads';
  }
  if (changed !== expected.join('\0') + '\0' ||
      git(['merge-base', schemaRevision, target]).trim() !== schemaRevision ||
      !routineUpgrade(git, schemaRevision, target)) {
    throw new Error('Requires separate maintenance qualification');
  }
  return 'maintenance-9-to-18';
}
