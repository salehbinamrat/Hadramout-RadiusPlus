import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(join(root, name), 'utf8');
const snippet = read('deploy/nginx/uploads.inc');
const include = 'include /etc/nginx/snippets/salfanet-uploads.conf;';
const legacy = `    location /uploads/ {
        alias /var/data/salfanet/uploads/;
        access_log off;
        try_files $uri =404;
        location ~* \\.(jpg|png)$ {
            expires 1y;
            add_header Cache-Control 'public, immutable';
        }
        location ~* \\.(php|js)$ { deny all; }
    }
`;
const portal = `server {
    location /api/ {
        proxy_pass http://127.0.0.1:3001;
    }
    location / {
        proxy_pass http://127.0.0.1:3000;
    }
}
`;
const redirect = `server {
    location / {
        return 301 https://$host$request_uri;
    }
}
`;
const withAlias = site => site.replace('    location / {', legacy + '    location / {');

function fixture(t, config) {
  const dir = mkdtempSync(join(tmpdir(), 'rp-proxy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const site = join(dir, 'site');
  writeFileSync(site, config);
  writeFileSync(join(dir, 'nginx'), `#!/bin/bash
echo "$*" >>"$NGINX_SITE.calls"
[[ "$1" != "$REJECT" ]]
`, { mode: 0o700 });
  return {
    read: () => readFileSync(site, 'utf8'),
    calls: () => readFileSync(site + '.calls', 'utf8'),
    entries: () => readdirSync(dir).sort(),
    run: (reject = '') => spawnSync('bash', ['deploy/fix-nginx-uploads.sh'], {
      cwd: root, encoding: 'utf8', timeout: 5000,
      env: { PATH: dir + ':' + process.env.PATH, NGINX_SITE: site, REJECT: reject },
    }),
  };
}

test('all installed portal layouts route uploads independently of the catch-all', () => {
  for (const [path, count] of [
    ['deploy/nginx-salfanet.conf', 1], ['deploy/nginx/salfanet.conf', 1],
    ['deploy/salfanet-subdomains.conf', 4], ['frontend/production/nginx-salfanet-radius.conf', 2],
    ['frontend/vps-install/install-nginx.sh', 2],
  ]) {
    const source = read(path);
    assert.equal(source.split(include).length - 1, count, path);
    assert.equal(source.split('location /api/ {').length - 1, count, path);
    assert.doesNotMatch(source, /alias\s+[^;]*\/uploads\//);
  }
  assert.match(snippet, /rewrite \^ \/api\$uri last;/);
  assert.match(snippet, /proxy_pass http:\/\/127\.0\.0\.1:3001\/api\/uploads\//);
  assert.match(snippet, /proxy_cache off;/);
  assert.match(snippet, /Cache-Control "private, no-store" always/);
  assert.equal(snippet.match(/access_log off;/g).length, 2);
});

test('legacy migration covers mixed servers, retains HTTPS redirects and is idempotent', t => {
  const f = fixture(t, withAlias(redirect) + withAlias(portal) + portal);
  const migrated = f.run();
  assert.equal(migrated.status, 0, migrated.stderr);
  const actual = f.read();
  assert.doesNotMatch(actual, /^\s*alias\s|immutable/m);
  assert.equal(actual.split('location ^~ /api/uploads/').length - 1, 2);
  assert.equal(actual.split('return 301 https://$host$request_uri;').length - 1, 2);
  assert.equal(f.run().status, 0);
  assert.equal(f.read(), actual);
  assert.equal(f.calls(), '-t\n-s reload\n');
});

test('custom upload policy is preserved without any command to Nginx', t => {
  const custom = withAlias(portal).replace('access_log off;', 'auth_request /check;');
  const f = fixture(t, custom);
  assert.equal(f.run().status, 1);
  assert.equal(f.read(), custom);
  assert.deepEqual(f.entries(), ['nginx', 'site']);
});

test('failed validation or reload restores the original Nginx site byte for byte', t => {
  for (const reject of ['-t', '-s']) {
    const original = withAlias(portal);
    const f = fixture(t, original);
    assert.equal(f.run(reject).status, 1);
    assert.equal(f.read(), original);
    assert.equal(f.calls(), reject === '-t' ? '-t\n' : '-t\n-s reload\n');
  }
});
