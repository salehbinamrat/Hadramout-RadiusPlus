import 'server-only'
/**
 * RADIUS Change of Authorization (CoA) & Disconnect Utilities
 * 
 * This module provides utilities to send RADIUS CoA and Disconnect-Request
 * packets DIRECTLY to MikroTik NAS (not to FreeRADIUS) for:
 * 1. Disconnecting active sessions (Disconnect-Request)
 * 2. Applying profile changes to active sessions (CoA-Request)
 * 
 * Requirements:
 * - MikroTik configured with: /radius incoming set accept=yes port=3799
 * - radclient installed on server (freeradius-utils)
 * 
 * IMPORTANT: CoA must be sent to the NAS (MikroTik) IP address, not to FreeRADIUS!
 * The NAS IP is obtained from radacct.nasipaddress field.
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, writeFile, rm } from 'fs/promises';

const execFileAsync = promisify(execFile);

// Default CoA settings - these should match MikroTik RADIUS client secret
const DEFAULT_COA_PORT = process.env.RADIUS_COA_PORT || '3799';
const DEFAULT_COA_SECRET = process.env.RADIUS_COA_SECRET || '';
if (!DEFAULT_COA_SECRET) {
  console.warn('[CoA] No default secret configured; requests require an explicit NAS secret.');
}

interface CoAResult {
  success: boolean;
  message?: string;
  error?: string;
  response?: string;
  targetHost?: string;
}

interface SessionInfo {
  username?: string;
  sessionId?: string;
  nasIpAddress?: string;  // THIS IS THE TARGET - MikroTik IP where to send CoA
  framedIpAddress?: string;
  acctSessionId?: string;
  nasSecret?: string;  // Router secret for CoA (optional, uses default if not set)
}

interface ProfileAttributes {
  downloadSpeed?: number; // in Mbps
  uploadSpeed?: number; // in Mbps
  groupName?: string;
  rateLimit?: string; // Format: "downloadM/uploadM"
}

/**
 * Execute radclient command to send RADIUS packets
 * @param host - Target NAS IP (MikroTik)
 * @param port - CoA port (default 3799)
 * @param type - 'coa' or 'disconnect'
 * @param secret - RADIUS secret (must match MikroTik RADIUS client secret)
 * @param attributes - RADIUS attributes to send
 */
// radclient validates the RADIUS packet itself. Only an actual received packet
// of the expected type, on a successful process exit, confirms a change.
function responseKind(stdout: string, stderr: string, type: 'coa' | 'disconnect', failed: boolean) {
  const output = stdout + '\n' + stderr;
  const packets = [...output.matchAll(/^\s*Received (CoA-ACK|CoA-NAK|Disconnect-ACK|Disconnect-NAK)\s+Id\s+\d+\b[^\r\n]*$/gm)];
  const prefix = type === 'coa' ? 'CoA' : 'Disconnect';
  if (packets.length === 1 && packets[0][1] === prefix + '-NAK') return 'nak';
  if (packets.length === 1 && packets[0][1] === prefix + '-ACK' && !failed && !/\bNo reply\b/i.test(output)) return 'ack';
  if (packets.length === 0 && /\bNo reply\b/i.test(output)) return 'timeout';
  return 'unconfirmed';
}

// A single RADIUS text value cannot inject another attribute, a packet or
// an escape sequence. Quoted values preserve ordinary spaces and Unicode.
function safeText(value: string): boolean {
  return typeof value === 'string' && value.length > 0 && !/[\x00-\x1f\x7f"\\]/.test(value);
}
function quotedAttribute(name: string, value: string): string {
  return name + '="' + value + '"';
}

async function executeRadclient(
  host: string,
  port: string,
  type: 'coa' | 'disconnect',
  secret: string,
  attributes: string
): Promise<CoAResult> {
  const safeHost = String(host).trim();
  const safePort = String(port).trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(safeHost) ||
      !/^\d{1,5}$/.test(safePort) || Number(safePort) < 1 || Number(safePort) > 65535) {
    return { success: false, error: 'Invalid NAS host or CoA port' };
  }
  const resolvedSecret = typeof secret === 'string' && secret.startsWith('enc:v1:') ? (await import('@/server/crypto/secret-vault')).decryptSecretSafe(secret) : secret;
  if (!resolvedSecret || resolvedSecret !== resolvedSecret.trim() || /[\x00-\x1f\x7f]/.test(resolvedSecret)) {
    return { success: false, error: 'Missing or invalid NAS secret', targetHost: safeHost };
  }
  let dir: string | undefined;
  try {
    // mkdtemp creates a private directory; exclusive files are owner-only.
    // -S keeps the shared secret out of process arguments.
    dir = await mkdtemp('/tmp/hadramout-coa-');
    const packetFile = dir + '/packet';
    const secretFile = dir + '/secret';
    await writeFile(packetFile, attributes + '\n', { mode: 0o600, flag: 'wx' });
    await writeFile(secretFile, secret + '\n', { mode: 0o600, flag: 'wx' });
    const args = ['-x', '-d', '/usr/share/freeradius', '-t', '3', '-r', '1',
      '-f', packetFile, '-S', secretFile, safeHost + ':' + safePort, type];
    const label = type === 'coa' ? 'CoA' : 'Disconnect';
    for (let attempt = 1; attempt <= 2; attempt++) {
      let stdout = '', stderr = '', failed = false;
      try {
        const res = await execFileAsync('radclient', args, { timeout: 10000 });
        stdout = String(res.stdout || '');
        stderr = String(res.stderr || '');
      } catch (error: unknown) {
        failed = true;
        const execErr = error as { stdout?: unknown; stderr?: unknown } | null;
        stdout = String(execErr?.stdout || '');
        stderr = String(execErr?.stderr || '');
      }
      const kind = responseKind(stdout, stderr, type, failed);
      // Never log or return the raw command, packet attributes, or error text.
      if (kind === 'ack') return { success: true, message: label + '-ACK received',
        response: 'Received ' + label + '-ACK', targetHost: safeHost };
      if (kind === 'nak') return { success: false, error: label + '-NAK received - NAS rejected the request',
        response: 'Received ' + label + '-NAK', targetHost: safeHost };
      if (kind === 'timeout' && attempt < 2) {
        await new Promise(r => setTimeout(r, 400));
        continue;
      }
      return { success: false, error: kind === 'timeout' ? 'No reply from NAS' : 'No confirmed RADIUS response',
        response: kind === 'timeout' ? 'No reply from NAS' : 'Unconfirmed response', targetHost: safeHost };
    }
    return { success: false, error: 'No confirmed RADIUS response', targetHost: safeHost };
  } catch {
    return { success: false, error: 'Failed to execute radclient', targetHost: safeHost };
  } finally {
    if (dir) {
      try { await rm(dir, { recursive: true, force: true }); }
      catch { console.error('[CoA] Failed to clean private temporary directory'); }
    }
  }
}

/**
 * Send Disconnect-Request to terminate a user session
 * IMPORTANT: This sends directly to the NAS (MikroTik), not to FreeRADIUS
 * 
 * @param session - Session info including nasIpAddress (target MikroTik)
 * @param options - Override host/port/secret if needed
 */
export async function sendDisconnectRequest(
  session: SessionInfo,
  options?: {
    host?: string;  // Override NAS IP (default: use session.nasIpAddress)
    port?: string;
    secret?: string;
  }
): Promise<CoAResult> {
  // Target is the NAS IP (MikroTik) - NOT FreeRADIUS!
  const host = options?.host || session.nasIpAddress;
  const port = options?.port || DEFAULT_COA_PORT;
  const secret = options?.secret ?? session.nasSecret ?? DEFAULT_COA_SECRET;
  
  if (!host) {
    return {
      success: false,
      error: 'No NAS IP address provided - cannot send Disconnect-Request without knowing which MikroTik to contact',
    };
  }
  
  // A NAS address alone is not a session selector. Reject unsafe text before
  // constructing any packet, even if another selector is valid.
  if ((!session.username && !session.acctSessionId) ||
      [session.username, session.acctSessionId, session.framedIpAddress].some(v => v != null && v !== '' && !safeText(v))) {
    return { success: false, error: 'Missing or invalid session identifiers' };
  }

  // Build attributes for Disconnect-Request
  const attributeLines: string[] = [];

  // NAS-IP-Address: required by RFC 5176 to identify the NAS
  // Use the host (NAS IP) as the NAS-IP-Address attribute
  if (host) {
    attributeLines.push(`NAS-IP-Address=${host}`);
  }

  if (session.username) {
    attributeLines.push(quotedAttribute('User-Name', session.username));
  }
  
  // Acct-Session-Id is crucial for MikroTik to identify the session
  if (session.acctSessionId) {
    attributeLines.push(quotedAttribute('Acct-Session-Id', session.acctSessionId));
  }
  
  // Framed-IP-Address can also help identify the session
  if (session.framedIpAddress) {
    attributeLines.push(quotedAttribute('Framed-IP-Address', session.framedIpAddress));
  }
  
  if (attributeLines.length === 0) {
    return {
      success: false,
      error: 'No session identifiers provided (need at least username or session-id)',
    };
  }
  
  const attributes = attributeLines.join('\n');
  
  console.log(`[CoA] Sending Disconnect-Request to NAS ${host} for user: ${session.username}`);
  
  return executeRadclient(host, port, 'disconnect', secret, attributes);
}

/**
 * Send CoA-Request to modify an active session (e.g., change speed)
 * IMPORTANT: This sends directly to the NAS (MikroTik), not to FreeRADIUS
 * 
 * @param session - Session info including nasIpAddress (target MikroTik)
 * @param newAttributes - New attributes to apply (rate-limit, etc.)
 * @param options - Override host/port/secret if needed
 */
export async function sendCoARequest(
  session: SessionInfo,
  newAttributes: ProfileAttributes,
  options?: {
    host?: string;  // Override NAS IP (default: use session.nasIpAddress)
    port?: string;
    secret?: string;
  }
): Promise<CoAResult> {
  // Target is the NAS IP (MikroTik) - NOT FreeRADIUS!
  const host = options?.host || session.nasIpAddress;
  const port = options?.port || DEFAULT_COA_PORT;
  const secret = options?.secret ?? session.nasSecret ?? DEFAULT_COA_SECRET;
  
  if (!host) {
    return {
      success: false,
      error: 'No NAS IP address provided - cannot send CoA without knowing which MikroTik to contact',
    };
  }
  
  // A NAS address alone is not a session selector. Reject unsafe text before
  // constructing any packet, even if another selector is valid.
  if ((!session.username && !session.acctSessionId) ||
      [session.username, session.acctSessionId, session.framedIpAddress].some(v => v != null && v !== '' && !safeText(v))) {
    return { success: false, error: 'Missing or invalid session identifiers' };
  }

  // Build attributes for CoA-Request
  const attributeLines: string[] = [];

  // NAS-IP-Address: required by RFC 5176 to identify the NAS
  if (host) {
    attributeLines.push(`NAS-IP-Address=${host}`);
  }

  // Session identification (at least one required)
  if (session.username) {
    attributeLines.push(quotedAttribute('User-Name', session.username));
  }
  
  if (session.acctSessionId) {
    attributeLines.push(quotedAttribute('Acct-Session-Id', session.acctSessionId));
  }
  
  if (session.framedIpAddress) {
    attributeLines.push(quotedAttribute('Framed-IP-Address', session.framedIpAddress));
  }
  
  // A CoA must request an actual change, not just identify a session.
  const hasSpeed = typeof newAttributes.downloadSpeed === 'number' && Number.isFinite(newAttributes.downloadSpeed) && newAttributes.downloadSpeed > 0 &&
    typeof newAttributes.uploadSpeed === 'number' && Number.isFinite(newAttributes.uploadSpeed) && newAttributes.uploadSpeed > 0;
  if ((!newAttributes.rateLimit && !hasSpeed && !newAttributes.groupName) ||
      [newAttributes.rateLimit, newAttributes.groupName].some(v => v != null && v !== '' && !safeText(v))) {
    return { success: false, error: 'Missing or invalid profile attributes' };
  }
  // New attributes to apply
  if (newAttributes.rateLimit) {
    attributeLines.push(quotedAttribute('Mikrotik-Rate-Limit', newAttributes.rateLimit));
  } else if (hasSpeed) {
    // Format: rx-rate[/tx-rate] [rx-burst/tx-burst] [rx-burst-threshold/tx-burst-threshold] [rx-burst-time/tx-burst-time] [priority] [rx-limit/tx-limit]
    // Simple format: download/upload (from user perspective, so rx=download, tx=upload for MikroTik)
    const rateLimit = `${newAttributes.downloadSpeed}M/${newAttributes.uploadSpeed}M`;
    attributeLines.push(quotedAttribute('Mikrotik-Rate-Limit', rateLimit));
  }
  
  if (newAttributes.groupName) {
    attributeLines.push(quotedAttribute('Mikrotik-Group', newAttributes.groupName));
  }
  
  if (attributeLines.length < 2) { // Need at least identifier + one attribute
    return {
      success: false,
      error: 'Need at least session identifier and one attribute to change',
    };
  }
  
  const attributes = attributeLines.join('\n');
  
  console.log(`[CoA] Sending CoA-Request to NAS ${host} for user: ${session.username}`);
  
  return executeRadclient(host, port, 'coa', secret, attributes);
}

/**
 * Disconnect a user session - sends to the correct NAS
 */
export async function disconnectUserSessions(
  username: string,
  sessions: SessionInfo[],
  options?: {
    port?: string;
    secret?: string;
  }
): Promise<CoAResult[]> {
  const results: CoAResult[] = [];
  
  for (const session of sessions) {
    const result = await sendDisconnectRequest(
      { ...session, username },
      {
        host: session.nasIpAddress, // Send to this specific NAS
        port: options?.port,
        secret: options?.secret ?? session.nasSecret,
      }
    );
    results.push(result);
    
    // Each active session is independent; one ACK does not disconnect the others.
  }
  
  if (sessions.length === 0) {
    results.push({
      success: false,
      error: 'No sessions provided - need nasIpAddress to send disconnect',
    });
  }
  
  return results;
}

/**
 * Apply profile changes to all active sessions of a user
 * This uses CoA to update attributes without disconnecting
 */
export async function applyProfileChangeToActiveSessions(
  username: string,
  sessions: SessionInfo[],
  newProfile: ProfileAttributes,
  options?: {
    port?: string;
    secret?: string;
    fallbackToDisconnect?: boolean;
  }
): Promise<{ success: boolean; results: CoAResult[]; action: 'coa' | 'disconnect' | 'none' }> {
  const results: CoAResult[] = [];
  let anySuccess = false;
  
  // Try CoA for each session - send to respective NAS
  for (const session of sessions) {
    const result = await sendCoARequest(
      { ...session, username },
      newProfile,
      {
        host: session.nasIpAddress, // Send to this specific NAS
        port: options?.port,
        secret: options?.secret ?? session.nasSecret,
      }
    );
    results.push(result);
    
    if (result.success) {
      anySuccess = true;
    }
  }
  
  if (sessions.length === 0) {
    results.push({
      success: false,
      error: 'No sessions provided - need nasIpAddress to send CoA',
    });
  }
  
  // If CoA failed and fallback is enabled, disconnect instead
  // User will reconnect and get new attributes
  if (!anySuccess && options?.fallbackToDisconnect && sessions.length > 0) {
    console.log(`[CoA] CoA failed, falling back to disconnect for user: ${username}`);
    
    const disconnectResults = await disconnectUserSessions(username, sessions, options);
    
    return {
      success: disconnectResults.length > 0 && disconnectResults.every(r => r.success),
      results: disconnectResults,
      action: 'disconnect',
    };
  }
  
  return {
    success: sessions.length > 0 && results.every(r => r.success),
    results,
    action: anySuccess ? 'coa' : 'none',
  };
}

/**
 * Check if radclient is available on the system
 */
export async function isRadclientAvailable(): Promise<boolean> {
  try {
    await execFileAsync('radclient', ['-v'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Test CoA connection to a specific NAS (MikroTik)
 * This sends a test CoA to verify connectivity
 */
export async function testCoAConnection(options: {
  host: string;  // NAS IP (MikroTik) - REQUIRED
  port?: string;
  secret?: string;
}): Promise<CoAResult> {
  if (!options.host) {
    return {
      success: false,
      error: 'Host (NAS IP) is required for CoA test',
    };
  }
  
  const port = options.port || DEFAULT_COA_PORT;
  const secret = options.secret ?? DEFAULT_COA_SECRET;
  
  console.log(`[CoA] Testing connection to NAS ${options.host}:${port}`);
  
  // Send a test CoA with dummy user - this will likely get NAK but proves connectivity
  return executeRadclient(options.host, port, 'coa', secret, 'User-Name=__coa_test__');
}

/**
 * Test CoA to localhost (FreeRADIUS) - for basic radclient testing only
 */
export async function testLocalCoA(): Promise<CoAResult> {
  console.log(`[CoA] Testing local FreeRADIUS CoA (127.0.0.1:3799)`);
  return executeRadclient('127.0.0.1', '3799', 'coa', DEFAULT_COA_SECRET, 'User-Name=__test__');
}
