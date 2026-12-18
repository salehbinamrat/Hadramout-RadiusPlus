import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as portalCookie from '../src/server/auth/portal-cookie.ts';

const REPO_ROOT = path.resolve(process.cwd());

test('P2-AuthCookie: Issues HttpOnly SameSite=Lax Secure cookies and supports Cookie-first + Bearer fallback', () => {
  const setCookie = portalCookie.buildPortalSetCookieHeader('agent', 'tok.abc.123', {
    maxAgeSeconds: 3600,
    isProduction: true,
  });
  assert.match(setCookie, /hadramout_agent_session=tok\.abc\.123/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /Max-Age=3600/);

  const makeHeaders = (obj) => ({ get: (k) => obj[k.toLowerCase()] ?? null });

  // Cookie takes precedence over Bearer header
  assert.equal(
    portalCookie.extractPortalToken(
      'agent',
      makeHeaders({
        cookie: 'foo=bar; hadramout_agent_session=cookie-tok-1',
        authorization: 'Bearer bearer-tok-2',
      }),
    ),
    'cookie-tok-1',
  );

  // Flutter mobile clients sending only Bearer header continue to work seamlessly
  assert.equal(
    portalCookie.extractPortalToken(
      'customer',
      makeHeaders({ authorization: 'Bearer flutter-tok-99' }),
    ),
    'flutter-tok-99',
  );

  // Logout clears cookie with Max-Age=0
  const clearCookie = portalCookie.buildPortalClearCookieHeader('agent', true);
  assert.match(clearCookie, /Max-Age=0/);
});

test('P2-CronAndWg: radacct_retention wired in cron route & vps-wg-peer hardened with execFile', () => {
  const cronRoute = fs.readFileSync(path.join(REPO_ROOT, 'backend/src/app/api/cron/route.ts'), 'utf8');
  assert.match(cronRoute, /pruneClosedRadacctHistory/);
  assert.match(cronRoute, /case 'radacct_retention':/);

  const wgRoute = fs.readFileSync(path.join(REPO_ROOT, 'backend/src/app/api/network/vps-wg-peer/route.ts'), 'utf8');
  assert.match(wgRoute, /execFile/);
  assert.doesNotMatch(wgRoute, /echo "\$\{privateKey\}" \| wg pubkey/);
  assert.doesNotMatch(wgRoute, /exec\(`wg show \$\{WG_IFACE\} dump`\)/);

  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'frontend/vps-install/safe-update/benchmark-radius-load.sh')), true);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'docs/DEPLOYMENT-CONSOLIDATION-AR.md')), true);
});
