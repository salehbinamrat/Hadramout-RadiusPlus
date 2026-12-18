/**
 * Shared WireGuard utilities used by both:
 *   - /api/network/vps-wg-peer  (manages peers via API)
 *   - /api/network/vpn-client   (DELETE handler removes peer directly)
 *
 * Functions here are server-only (Node.js fs/child_process).
 * Hardened to validate interface & Base64 public keys and execute commands
 * via `execFile` (never shell string interpolation).
 */

import { execFile as execFileCb } from 'child_process';
import { promisify } from 'util';
import { readFile, writeFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomBytes } from 'crypto';

const execFile = promisify(execFileCb);

const WG_IFACE_PATTERN = /^[a-zA-Z0-9_-]{1,15}$/;
const WG_PUBKEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

const rawIface = (process.env.WG_IFACE || 'wg0').trim();
export const WG_IFACE = WG_IFACE_PATTERN.test(rawIface) ? rawIface : 'wg0';
export const WG_CONF = `/etc/wireguard/${WG_IFACE}.conf`;

export function isValidWireGuardPublicKey(pubKey: string): boolean {
  return WG_PUBKEY_PATTERN.test(String(pubKey || '').trim());
}

/**
 * Remove a [Peer] block (and its optional leading "# Peer:" comment) from wg.conf,
 * then apply the change with `wg syncconf` (zero-downtime) using safe execFile calls.
 */
export async function removePeerFromConf(pubKey: string): Promise<void> {
  const normalizedKey = String(pubKey || '').trim();
  if (!isValidWireGuardPublicKey(normalizedKey)) {
    throw new Error('Invalid WireGuard public key format');
  }

  let conf = '';
  try {
    conf = await readFile(WG_CONF, 'utf8');
  } catch {
    return;
  }

  const escaped = normalizedKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `(#[^\\n]*\\n)?\\[Peer\\]\\n(?:[^\\n]*\\n)*?PublicKey\\s*=\\s*${escaped}[^\\n]*\\n(?:[^\\n]*\\n)*?(?=\\n|$)`,
    'g',
  );
  const cleaned = conf.replace(re, '');
  await writeFile(WG_CONF, cleaned, 'utf8');

  const tmpStripPath = join(tmpdir(), `wg-strip-${randomBytes(8).toString('hex')}.conf`);
  try {
    const { stdout } = await execFile('wg-quick', ['strip', WG_IFACE], { timeout: 10_000 });
    await writeFile(tmpStripPath, stdout, { mode: 0o600 });
    await execFile('wg', ['syncconf', WG_IFACE, tmpStripPath], { timeout: 10_000 });
  } catch {
    try {
      await execFile('wg', ['set', WG_IFACE, 'peer', normalizedKey, 'remove'], { timeout: 10_000 });
    } catch {
      /* ignore */
    }
  } finally {
    await unlink(tmpStripPath).catch(() => {});
  }
}
