#!/bin/bash
# Root-owned, read-only HTTP health probes. Never follow redirects or use proxy env.
verify_proxy_health() {
  local expected=$1 origin=$2 code
  code=$(curl --noproxy '*' --silent --fail --max-time 3 --output /dev/null --write-out '%{http_code}' "$origin/admin/login") || return 1
  [ "$code" = 200 ] || return 1
  # Append the status code after the bounded JSON body; reject redirects even when curl -f accepts them.
  curl --noproxy '*' --silent --fail --max-time 3 --max-filesize 16384 --write-out '\n%{http_code}' "$origin/api/health" |
    node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{let i=s.lastIndexOf("\n");if(s.slice(i+1)!=="200")process.exit(1);let v=JSON.parse(s.slice(0,i));let e=process.argv[1];if(v.status!=="ok"||(e&&(v.commit!==e||v.dbReady!==true)))process.exit(1)}catch{process.exit(1)}})' "$expected"
}
