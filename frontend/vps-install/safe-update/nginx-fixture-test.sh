#!/bin/bash
# Real Nginx reverse proxy with synthetic HTTP upstreams, isolated from live data.
set -Eeuo pipefail
[ -f /etc/debian_version ] && [ "$(id -u)" = 0 ]
[ ! -d /var/www/salfanet-radius ] || exit 1
dir=$(mktemp -d)
pid=
cleanup() {
  if [ -f "$dir/nginx.pid" ]; then nginx -p "$dir/" -c "$dir/nginx.conf" -s quit >/dev/null 2>&1 || true; fi
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
source frontend/vps-install/safe-update/http-health.sh
target=$(printf '%040d' 1)
printf good >"$dir/mode"
cat >"$dir/upstream.cjs" <<'JS'
const http=require('node:http'),fs=require('node:fs');
const [file,target]=process.argv.slice(2);
http.createServer((req,res)=>{
  const mode=fs.readFileSync(file,'utf8').trim();
  if(req.url.startsWith('/api/uploads/')){
    // Deliberately unsafe upstream cache headers must not escape this location.
    res.setHeader('Cache-Control','public, max-age=3600');
    res.setHeader('CDN-Cache-Control','public');
    if(req.url==='/api/uploads/logos/public.png'){res.end('logo');return;}
    if(req.url==='/api/uploads/topup-proofs/ci-private-proof.jpg' &&
       (req.headers.authorization==='Bearer fixture' || req.headers.cookie==='session=fixture') &&
       mode==='good'){res.end('private');return;}
    res.statusCode=404;res.end('hidden');return;
  }
  if(req.url==='/admin/login'){
    res.statusCode=mode==='login-redirect'?302:200;
    res.end('synthetic login');return;
  }
  if(req.url!=='/api/health'){res.statusCode=404;res.end();return;}
  if(mode==='api-redirect')res.statusCode=302;
  else if(mode==='unavailable')res.statusCode=503;
  if(mode==='invalid-json'){res.end('<html>error</html>');return;}
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify(mode==='legacy'?{status:'ok'}:{status:'ok',commit:mode==='wrong-commit'?'0'.repeat(40):target,dbReady:mode!=='bad-db'}));
}).listen(18081,'127.0.0.1');
JS
node "$dir/upstream.cjs" "$dir/mode" "$target" &
pid=$!
sed 's/127.0.0.1:3001/127.0.0.1:18081/g' deploy/nginx/uploads.inc >"$dir/uploads.inc"
cat >"$dir/nginx.conf" <<EOF
pid $dir/nginx.pid;
error_log $dir/error.log;
events {}
http {
  access_log $dir/access.log;
  server {
    listen 127.0.0.1:18080;
    include $dir/uploads.inc;
    location / { proxy_pass http://127.0.0.1:18081; }
  }
}
EOF
nginx -p "$dir/" -c "$dir/nginx.conf" -t
nginx -p "$dir/" -c "$dir/nginx.conf"
ok=false
for i in $(seq 1 20); do
  if verify_proxy_health "$target" http://127.0.0.1:18080; then ok=true;break;fi
  sleep 1
done
[ "$ok" = true ]
proof() {
  local prefix=$1 expected=$2 body=$3 status
  shift 3
  status=$(curl --noproxy '*' -sS --max-time 5 -D "$dir/headers" -o "$dir/body" -w '%{http_code}' \
    "$@" "http://127.0.0.1:18080$prefix/uploads/topup-proofs/ci-private-proof.jpg")
  [ "$status" = "$expected" ]
  [ -z "$body" ] || [ "$(cat "$dir/body")" = "$body" ]
  grep -qi '^Cache-Control: private, no-store' "$dir/headers"
  grep -qi '^CDN-Cache-Control: no-store' "$dir/headers"
  grep -qi '^Referrer-Policy: no-referrer' "$dir/headers"
  ! grep -qi 'public' "$dir/headers" || return 1
}
for prefix in '' /api; do
  proof "$prefix" 404 hidden
  proof "$prefix" 200 private -H 'Authorization: Bearer fixture'
  proof "$prefix" 200 private -H 'Cookie: session=fixture'
  proof "$prefix" 404 hidden
  printf revoked >"$dir/mode"
  proof "$prefix" 404 hidden -H 'Authorization: Bearer fixture'
  printf good >"$dir/mode"
  [ "$(curl --noproxy '*' -fsS --max-time 5 "http://127.0.0.1:18080$prefix/uploads/logos/public.png")" = logo ]
done
for mode in login-redirect api-redirect unavailable invalid-json wrong-commit bad-db legacy; do
  printf '%s' "$mode" >"$dir/mode"
  if verify_proxy_health "$target" http://127.0.0.1:18080; then echo "Unexpected acceptance: $mode";exit 1;fi
done
# Legacy API can be checked for rollback; it cannot masquerade as the new target.
printf legacy >"$dir/mode"
verify_proxy_health "" http://127.0.0.1:18080
printf good >"$dir/mode"
verify_proxy_health "$target" http://127.0.0.1:18080
kill "$pid"
wait "$pid" || true
pid=
if verify_proxy_health "$target" http://127.0.0.1:18080; then exit 1;fi
proof '' 502 ''
proof /api 502 ''
grep -q '/api/health' "$dir/access.log"
if grep -q 'ci-private-proof' "$dir/access.log" "$dir/error.log"; then exit 1;fi
echo 'PASS: real Nginx routed both upload paths, forwarded cookies and bearer headers, kept logos public, refused stale access and protected errors and logs.'
echo 'PASS: real Nginx proxy; good, old, wrong SHA, database failure, redirect, malformed JSON and upstream outage.'
