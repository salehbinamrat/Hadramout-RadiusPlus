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
cat >"$dir/nginx.conf" <<EOF
pid $dir/nginx.pid;
error_log $dir/error.log;
events {}
http {
  access_log off;
  server {
    listen 127.0.0.1:18080;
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
echo 'PASS: real Nginx proxy; good, old, wrong SHA, database failure, redirect, malformed JSON and upstream outage.'
