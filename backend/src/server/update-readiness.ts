import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { APPROVAL_TAG, FULL_SHA, publisherKeyReady } from './server-update-policy.ts';

export const REQUEST_COMMAND = '/usr/local/sbin/hadramout-update-request';
const lib = '/usr/local/lib/hadramout-update/';
export const supervisorFiles = [
  REQUEST_COMMAND, '/etc/hadramout-update/app-user',
  ...['worker.sh', 'journal.mjs', 'verify-deployment.sh', 'db-backup-verify.sh', 'swap-dirs.sh',
    'verify-approval.mjs', 'copy-install-config.sh', 'check-install-tree.sh', 'verify-recovery.sh',
    'check-origin.sh', 'http-health.sh', 'failure-recover.sh', 'server-update-policy.ts',
    'check-migration-history.mjs', 'migrations-v24.json'].map(file => lib + file),
  ...['', '-failure-recover', '-recover', '-verify@'].map(part => '/etc/systemd/system/hadramout-update' + part + '.service'),
];

// A marker under /run is created by systemd only after the unmodified
// recovery worker returns successfully, after PM2. Reboot clears it.
export function recoveryBootReady() {
  try {
    const marker = '/run/hadramout-update-verified.pem';
    const st = lstatSync(marker);
    if (!st.isFile() || st.uid !== 0 || (st.mode & 0o022) !== 0 || st.size < 1 || st.size > 4096) return false;
    return existsSync('/etc/systemd/system/pm2-salfanet.service.d/hadramout-update.conf') &&
      existsSync('/etc/systemd/system/hadramout-update-verify@salfanet.service.d/radiusplus.conf') &&
      readFileSync(marker).equals(readFileSync('/etc/hadramout-update/publisher.pem'));
  } catch { return false; }
}

// Presence is a preliminary check only. The privileged worker repeats the full health and trust checks.
export function updateReadiness(installed: string, source: boolean, running: string | undefined,
  exists: (path: string) => boolean = existsSync, trust: () => boolean = publisherKeyReady,
  boot: () => boolean = recoveryBootReady) {
  const checks = {
    source: source && FULL_SHA.test(installed),
    build: FULL_SHA.test(installed) && installed === running,
    supervisor: supervisorFiles.every(path => exists(path)),
    publisher: trust(),
  };
  const recovery = checks.supervisor && checks.publisher && boot();
  return { checks:{ ...checks, recovery }, ready: recovery && Object.values(checks).every(Boolean) };
}

// Keep in sync with the worker. A change to the privileged updater itself needs separate qualification.
export const protectedPaths = [
  'backend/prisma', 'frontend/prisma', 'deploy/freeradius', 'backend/freeradius-config',
  'deploy/migrations-v24.json', 'deploy/check-migration-history.mjs',
  'frontend/vps-install/safe-update', 'backend/src/server/server-update-policy.ts',
];

export function routineUpgrade(git: (args: string[]) => string, local: string, target: string) {
  if (!FULL_SHA.test(local) || !FULL_SHA.test(target) || local === target) return false;
  return git(['diff', '--name-only', '--no-renames', '-z', local, target, '--', ...protectedPaths]) === '';
}

// Keep Git independent of local user configuration. Only pass the service's HTTPS transport settings.
export function discoveryGitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    NODE_ENV: env.NODE_ENV, PATH: env.PATH, GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'https',
    https_proxy: env.https_proxy || env.HTTPS_PROXY,
    no_proxy: env.no_proxy || env.NO_PROXY,
  };
}

// ls-remote returns a second (peeled) line for annotated tags. Only the commit can
// be compared with the approved target. A malformed response is not a missing tag.
export function parsePublishedRefs(output:string) {
  const main='refs/heads/main', tag='refs/tags/'+APPROVAL_TAG, peeled=tag+'^{}';
  const refs = new Map<string,string>();
  for (const line of output.trim().split(/\r?\n/)) {
    const [sha,ref,...extra]=line.split('\t');
    if (!FULL_SHA.test(sha) || ![main,tag,peeled].includes(ref) || extra.length || refs.has(ref)) return null;
    refs.set(ref,sha);
  }
  if (!refs.has(main) || (refs.has(peeled) && !refs.has(tag))) return null;
  return {main:refs.get(main)!,tag:refs.get(peeled) ?? refs.get(tag) ?? null};
}

// Only overlapping display reads are shared. A confirmation must always do a fresh check.
export function shareDisplayReads<T>(discover:()=>Promise<T>) {
  let pending:Promise<T>|undefined;
  return (fresh=false) => {
    if (fresh) return discover();
    return pending ??= discover().finally(()=>{pending=undefined;});
  };
}
