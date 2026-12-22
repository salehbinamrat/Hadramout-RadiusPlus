import 'server-only';
import { isIP } from 'node:net';
import { spawn } from 'node:child_process';
import { prisma } from '@/server/db/client';
import { decryptSecret } from '@/server/crypto/secret-vault';
import { resolveBlastRadiusPolicy } from '@/lib/radius-security-policy';

function isReservedSource(value:string) {
  return isIP(value)===4 ? value.startsWith('127.') : value==='::1';
}

// Read only fields needed for RADIUS. Legacy NAS rows may lack API credentials.
async function snapshot(force: boolean) {
  const all = await prisma.$queryRaw<Array<{
    nasname: string; secret: string; subnet: string | null; isRadiusServer: boolean | null;
  }>>`
    SELECT r.nasname, r.secret, vs.subnet, vc.isRadiusServer
    FROM nas r
    LEFT JOIN vpn_clients vc ON vc.id = r.vpnClientId
    LEFT JOIN vpn_servers vs ON vs.id = vc.vpnServerId
    WHERE r.isActive = 1 AND r.authMode = 'radius'
    ORDER BY r.nasname, r.id
  `;
  // A legacy localhost entry is never a remote NAS. Keep the stock internal
  // client in clients.conf and exclude it from VPN gateway derivation as well.
  const rows = all.filter(row=>!isReservedSource(row.nasname));
  if (all.length && !rows.length) throw failed();
  if (all.length!==rows.length) console.warn('[NAS] Reserved local source excluded', all.length-rows.length);
  const clients = rows.map(row => ({ address: row.nasname, secret: decryptSecret(row.secret) }));
  // Keep the existing masquerading CHR gateway only for a single shared secret.
  const gateways = new Map<string, Set<string>>();
  rows.forEach(({ subnet, isRadiusServer }, i) => {
    if (!subnet || isRadiusServer) return;
    const parts = subnet.split('/')[0].split('.');
    if (parts.length !== 4) return;
    const address = [...parts.slice(0, 3), '1'].join('.');
    const secrets = gateways.get(address) ?? new Set<string>();
    secrets.add(clients[i].secret);
    gateways.set(address, secrets);
  });
  for (const [address, secrets] of gateways) {
    if (secrets.size === 1 && !clients.some(c => c.address === address)) {
      clients.push({ address, secret: [...secrets][0] });
    }
  }
  const { requireMessageAuthenticator, limitProxyState } = resolveBlastRadiusPolicy();
  return JSON.stringify({ clients, requireMessageAuthenticator, limitProxyState, force });
}

const helper = '/usr/local/sbin/hadramout-nas-sync';
const failed = () => new Error('تعذرت مزامنة تعريفات NAS. تحقق من أداة المزامنة وعناوين المصدر والمفاتيح، ثم أعد المزامنة من شاشة FreeRADIUS.');

// One transaction across PM2 workers. No passwords in argv, logs or files owned by the app.
// An empty snapshot removes the last client. A failed application must never mean "unchanged".
export function syncNasClients(force = false): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/sudo', ['-n', '--', helper], {
      stdio: ['pipe', 'pipe', 'ignore'], timeout: 195_000,
    });
    let output = '';
    let requested = false;
    child.on('error', () => reject(failed()));
    child.stdin.on('error', () => reject(failed()));
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
      if (requested || output !== 'ready\n') return;
      requested = true;
      snapshot(force).then(payload => child.stdin.end(payload)).catch(() => {
        child.stdin.end();
        reject(failed());
      });
    });
    child.on('close', code => {
      if (code !== 0 || !requested || !/^ready\n(applied|unchanged)\n$/.test(output)) return reject(failed());
      resolve(output.endsWith('applied\n'));
    });
  });
}

export async function reloadFreeRadius(force = false): Promise<void> {
  await syncNasClients(force);
}
