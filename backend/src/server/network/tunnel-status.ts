import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const bounded = { timeout: 2000, maxBuffer: 8192, encoding: 'utf8' } as const;
const unknown = { serviceStatus: 'unknown', serviceEnabled: null } as const;

export function systemdStatus(output: string) {
  const fields = new Map(output.trim().split(/\r?\n/).map(s => {
    const i = s.indexOf('=');
    return [s.slice(0,i), s.slice(i+1)] as const;
  }));
  if (fields.get('LoadState') === 'not-found') return { serviceStatus:'not-installed', serviceEnabled:null };
  const active = fields.get('ActiveState') ?? '';
  const enable = fields.get('UnitFileState');
  return {
    serviceStatus: ['active','inactive','failed','activating','deactivating','reloading'].includes(active) ? active : 'unknown',
    serviceEnabled: enable === 'enabled' ? true :
      ['disabled','masked','static','enabled-runtime'].includes(enable ?? '') ? false : null,
  };
}

// This Prometheus gauge measures live HA connections. Registrations in old logs cannot establish liveness.
export function currentConnections(text: string) {
  const samples = text.split(/\r?\n/).filter(line => /^cloudflared_tunnel_ha_connections(?:\{|\s)/.test(line));
  if (samples.length !== 1) return null;
  const match = /^cloudflared_tunnel_ha_connections(?:\{[^}]*\})?\s+(\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?:\s+\d+)?\s*$/i.exec(samples[0]);
  const n = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export async function readConnections(port: string, request: typeof fetch = fetch) {
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return null;
  try {
    const response = await request('http://127.0.0.1:' + Number(port) + '/metrics', {
      redirect:'error', cache:'no-store', signal:AbortSignal.timeout(1200),
    });
    if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0, data = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024 * 1024) { await reader.cancel(); return null; }
      data += decoder.decode(value, {stream:true});
    }
    return currentConnections(data + decoder.decode());
  } catch { return null; }
}

export function listenPort(config: string): string | null {
  const ports = new Set(Array.from(config.matchAll(/^\s*listen\s+(?:(?:\[[^\]]+\]|[\d.]+|\*):)?(80|8080)(?=\s|;)/gm), m => m[1]));
  return ports.size === 1 ? [...ports][0] : null;
}

async function nginxPort() {
  for (const file of ['/etc/nginx/sites-available/salfanet','/etc/nginx/sites-enabled/default']) {
    try { return listenPort(await readFile(/*turbopackIgnore: true*/ file,'utf8')); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
  }
  return null;
}

const defaults = {
  version: async () => {
    try {
      const {stdout} = await run('cloudflared',['--version'],bounded);
      return {installed:true, version:stdout.trim()};
    } catch (e) {
      return {installed:(e as NodeJS.ErrnoException).code === 'ENOENT' ? false : null, version:''};
    }
  },
  unit: async () => {
    try {
      const {stdout} = await run('systemctl',['show','cloudflared.service','--property=LoadState,ActiveState,UnitFileState'],bounded);
      return systemdStatus(stdout);
    } catch { return unknown; }
  },
  tokenPresent: async () => {
    try {
      const file = await stat('/etc/cloudflared/token');
      return file.isFile() && file.size > 0;
    } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? false : null; }
  },
  port: nginxPort,
  gauge: () => readConnections(process.env.CLOUDFLARED_METRICS_PORT || '20241'),
};

export async function tunnelStatus(inputs = defaults) {
  const [binary, service, hasToken, port] = await Promise.all([
    inputs.version(),
    inputs.unit().then(async unit => ({
      ...unit, connections:unit.serviceStatus === 'active' ? await inputs.gauge() : null,
    })),
    inputs.tokenPresent(), inputs.port(),
  ]);
  return { cloudflared: { ...binary, ...service, tunnelConfig:{hasToken} }, nginx:{port} };
}

// Share only simultaneous local probes. Never cache the user's permissions or company record.
let pending: ReturnType<typeof tunnelStatus> | undefined;
export function getTunnelStatus() {
  return pending ??= tunnelStatus().finally(() => { pending = undefined; });
}
