import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

export function usableRadiusIPv4(ip: string) {
  const first = Number(ip.split('.')[0]);
  return isIPv4(ip) && first > 0 && first !== 127 && first < 224 && !ip.startsWith('169.254.');
}

// Never derive UDP endpoints from the panel domain, proxy headers or Cloudflare.
export function radiusServerAddress(env: Record<string, string | undefined> = process.env,
    interfaces = networkInterfaces()) {
  const configured = env.RADIUS_SERVER_IP?.trim();
  if (configured) return usableRadiusIPv4(configured) ? configured : '';
  const addresses = Object.entries(interfaces)
    .filter(([name]) => !/^(docker|br-|veth|virbr|wg\d|tun\d|tailscale|ppp\d)/.test(name))
    .flatMap(([, values]) => (values ?? []).filter(i => !i.internal && usableRadiusIPv4(i.address)).map(i => i.address));
  const pinned = env.VPS_IP?.trim();
  if (pinned && addresses.includes(pinned)) return pinned;
  const privateHosts = [...new Set(addresses.filter(ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)))];
  if (privateHosts.length>1) return ''; // An ambiguous host needs RADIUS_SERVER_IP.
  return privateHosts[0] ?? (pinned && usableRadiusIPv4(pinned) ? pinned : addresses.length===1 ? addresses[0] : '');
}

export function routerOsSecret(secret: string) {
  if (!/^[ -~]{6,128}$/.test(secret) || secret === 'secret123') return null;
  return '"' + secret.replace(/["\\$]/g, c => '\\' + c) + '"';
}
