import { readFile, realpath, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';

export function tunnelOrigin(input: unknown) {
  if (typeof input !== 'string') return null;
  const raw = input.trim().replace(/^https:\/\//i, '').replace(/\/$/, '');
  if (/[\s:#@/?%\\]/.test(raw)) return null;
  const host = domainToASCII(raw).toLowerCase();
  const labels = host.split('.');
  if (host.length > 253 || isIP(host) || labels.length < 2 ||
      labels.some(s => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))) return null;
  return 'https://' + host;
}

export function withAuthOrigin(text: string, origin: string) {
  const line = 'NEXTAUTH_URL="' + origin + '"';
  const set = /^[ \t]*(?:export[ \t]+)?NEXTAUTH_URL[ \t]*=[^\r\n]*/gm;
  if (set.test(text)) return text.replace(set,line);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  return text + (text && !text.endsWith('\n') ? newline : '') + line + newline;
}

// Fresh installations use symlinks. Updates may preserve distinct copies.
// Resolve every path before writing and don't rewrite the same physical file twice.
export async function updateAuthOrigins(paths: string[], origin: string, commit: () => Promise<unknown>) {
  const files = new Map<string,string>();
  for (const path of paths) {
    try {
      const file = await realpath(path);
      if (!files.has(file)) files.set(file,await readFile(file,'utf8'));
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
  if (!files.size) throw Error('missing environment');
  const changed: string[] = [];
  try {
    for (const [file,text] of files) {
      const next = withAuthOrigin(text,origin);
      if (text === next) continue;
      changed.push(file);
      await writeFile(file,next,'utf8');
    }
    await commit();
  } catch (error) {
    await Promise.allSettled(changed.map(file => writeFile(file,files.get(file)!,'utf8')));
    throw error;
  }
}

// Keep TLS, comments and unrelated listeners intact. Never report success for an unchanged file.
export async function changeHttpPort(path: string, port: '80' | '8080', apply: () => Promise<void>) {
  const previous = await readFile(path, 'utf8');
  const next = previous.replace(/^([ \t]*listen[ \t]+(?:(?:\[[^\]]+\]|[\d.]+|\*):)?)(80|8080)(?=\s|;)/gm,
    (_, prefix) => prefix + port);
  if (next === previous) throw Error('no applicable listener');
  try {
    await writeFile(path,next,'utf8');
    await apply();
  } catch (error) {
    await writeFile(path,previous,'utf8');
    throw error;
  }
}
