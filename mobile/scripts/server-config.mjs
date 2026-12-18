import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const UNCONFIGURED_SERVER = 'https://hadramout.invalid';

export function resolveBuildConfig({ serverUrl = '', publish = false, event = '', ref = '' } = {}) {
  if (publish && (event !== 'workflow_dispatch' || ref !== 'refs/heads/main')) {
    throw new Error('APK publication requires an explicit dispatch on main.');
  }
  const raw = serverUrl.trim();
  if (publish && !raw) throw new Error('Publication requires an explicit operator server URL.');
  const url = new URL(raw || UNCONFIGURED_SERVER);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Server URL must be an HTTP(S) origin without credentials, query, path or fragment.');
  }
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (host === 'salfa.my.id' || host.endsWith('.salfa.my.id')) {
    throw new Error('Upstream SALFANET server is not an approved build target.');
  }
  if (publish && (url.protocol !== 'https:' || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.invalid') || host.endsWith('.test') || host.endsWith('.example') || host.endsWith('.local') || host === '127.0.0.1' || host === '[::1]')) {
    throw new Error('Publication requires a real HTTPS operator server URL.');
  }
  return { serverUrl: url.origin, publish };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = resolveBuildConfig({
    serverUrl: process.env.REQUESTED_SERVER_URL || '',
    publish: process.env.REQUESTED_RELEASE === 'true',
    event: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
  });
  appendFileSync(process.env.GITHUB_OUTPUT, 'server_url=' + config.serverUrl + '\npublish=' + config.publish + '\n');
}
