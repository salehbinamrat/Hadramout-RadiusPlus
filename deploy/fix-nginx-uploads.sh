#!/bin/bash
# Operator-run from a reviewed checkout, never from the application update worker.
# Replace the installer’s old aliases in place. Leave custom sites for review.
set -Eeuo pipefail
umask 077
site="${NGINX_SITE:-/etc/nginx/sites-available/salfanet}"
if [[ ! -f "$site" ]] || ! command -v nginx >/dev/null; then
    echo '[nginx] No installed site or Nginx, skipped.'
    exit 0
fi
site=$(realpath "$site")
snippet=$(dirname -- "${BASH_SOURCE[0]}")/nginx/uploads.inc
# Dot files stay outside the sites-enabled/* glob, even for a non-symlink site.
dir=$(dirname -- "$site")
temp=$(mktemp "$dir/.uploads-new.XXXXXXXX")
trap 'rm -f -- "$temp"' EXIT
cp -p -- "$site" "$temp"
python3 -I - "$site" "$snippet" >"$temp" <<'PY'
from pathlib import Path
import re, sys, textwrap

old, snippet = [Path(name).read_text() for name in sys.argv[1:]]
proxy = textwrap.indent(snippet, '    ')
redirect = """    location ~ ^/(api/)?uploads/ {
        access_log off;
        error_log /dev/null;
        add_header Cache-Control "private, no-store" always;
        return 301 https://$host$request_uri;
    }
"""
include = '    include /etc/nginx/snippets/salfanet-uploads.conf;'
custom = '[nginx] Unrecognised site or upload policy, inspect manually. No changes.'
# Match only the layout emitted by the installer and distributed site files.
def update(match):
    server = match.group()
    if '    location /api/ {' in server and 'http://127.0.0.1:3001' in server:
        target = proxy
    elif 'return 301 https://$host$request_uri;' in server:
        target = redirect
    else:
        if 'uploads/' in server:
            raise SystemExit(custom)
        return server
    if target in server or (target == proxy and include in server):
        rest = server.replace(target, '').replace(include, '')
        if re.search(r'(?m)^\s*(?:alias|location|root)\s+[^\n]*uploads/', rest):
            raise SystemExit(custom)
        return server
    def remove_alias(block):
        body = block.group()
        if not re.search(r'(?m)^ +alias /[^ ;]+/;\s*$', body):
            raise SystemExit(custom)
        for line in body.splitlines()[1:]:
            if line.strip() and not line.strip().startswith((
                '#', 'alias ', 'access_log off;', 'try_files $uri =404;', 'location ~* ',
                'expires ', 'add_header Cache-Control ', 'add_header X-Content-Type-Options ',
                'deny all;', '}')):
                raise SystemExit(custom)
        return ''
    server = re.sub(r'(?ms)^    location /uploads/ \{\n.*?^    \}\n', remove_alias, server)
    if re.search(r'(?m)^\s*(?:alias|location|root)\s+[^\n]*uploads/', server):
        raise SystemExit(custom)
    catch = '    location / {'
    if server.count(catch) != 1:
        raise SystemExit(custom)
    return server.replace(catch, target + '\n' + catch)

result, count = re.subn(r'(?ms)^server \{\n.*?^\}', update, old)
if not count or count != len(re.findall(r'(?m)^\s*server\s*\{', old)):
    raise SystemExit(custom)
sys.stdout.write(result)
PY
if cmp -s -- "$temp" "$site"; then
    echo '[nginx] No changes needed.'
    exit 0
fi
backup=$(mktemp "$dir/.uploads-backup.XXXXXXXX")
cp -p -- "$site" "$backup"
mv -fT -- "$temp" "$site"
if ! nginx -t >/dev/null 2>&1 || ! nginx -s reload >/dev/null 2>&1; then
    mv -fT -- "$backup" "$site"
    echo '[nginx] Validation or reload failed. Restored original site.' >&2
    exit 1
fi
echo "[nginx] Uploads now go through the backend. Previous site stored at $backup"
