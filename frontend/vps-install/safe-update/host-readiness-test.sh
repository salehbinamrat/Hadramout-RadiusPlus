#!/bin/bash
set -euo pipefail
tool=$(cd "$(dirname "$0")" && pwd -P)
bash -n "$tool/host-readiness.sh"
source "$tool/host-readiness.sh"
set -euo pipefail
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
nginx() { [ "$1" = -T ] && cat "$d/site"; }
printf 'location /uploads/ { alias /custom/upload-store/; }\n' >"$d/site"
if no_static_uploads; then exit 1; fi
printf 'location /backup/ { alias /var/data/salfanet/uploads/; }\n' >"$d/site"
if no_static_uploads; then exit 1; fi
cp "$tool/../../../deploy/nginx/uploads.inc" "$d/site"
no_static_uploads
unset -f nginx
echo 'PASS: legacy upload aliases detected without printing the site.'
app=$d/app
mkdir -p "$app/.git" "$app/frontend" "$app/backend"
printf 'DATABASE_URL=mysql://fixture:fixture@127.0.0.1/db\n' >"$app/.env"
printf 'module.exports={}\n' >"$app/ecosystem.config.js"
ln -s ../.env "$app/frontend/.env"
ln -s ../.env "$app/backend/.env"
layout_ok "$app"
printf 'example\n' >"$app/frontend/.env.example"
layout_ok "$app"
touch "$app/frontend/.env.local"
if layout_ok "$app";then exit 1;fi
rm "$app/frontend/.env.local"
mkdir -p "$app/backend/public/uploads"
touch "$app/backend/public/uploads/local.jpg"
if layout_ok "$app";then exit 1;fi
rm "$app/backend/public/uploads/local.jpg"
layout_ok "$app"
rm "$app/backend/.env"
printf 'different config\n' >"$app/backend/.env"
if layout_ok "$app";then exit 1;fi
rm "$app/backend/.env"
ln -s ../.env "$app/backend/.env"
layout_ok "$app"
[ "$(disk_required_kb 10 20 30)" = 4194534 ]
[ "$(disk_required_kb 0 0 0)" = 4194304 ]
if disk_required_kb bad 0 0;then exit 1;fi
echo 'PASS: readiness layout checks, mismatched config, extra env, local uploads, and disk arithmetic.'

# Exercise the actual isolated wrapper's version branch with a synthetic
# executable. Never execute the production supervisor or relax its checks.
wrapper="$tool/lab-pnpm-wrapper.sh"
bash -n "$wrapper"
version_branch=$(grep -F '&& { [ "$1" = --version ] || [ "$1" = -v ]; };then exec "$real" "$@";fi' "$wrapper")
cat >"$d/version-fixture" <<'SH'
#!/bin/bash
[ "$#" = 1 ] && { [ "$1" = --version ] || [ "$1" = -v ]; } || exit 19
printf '11.21.0\n'
SH
chmod +x "$d/version-fixture"
for flag in --version -v;do
  [ "$(real="$d/version-fixture" branch="$version_branch" bash -eu -c 'eval "$branch";exit 20' bash "$flag")" = 11.21.0 ]
done
if real="$d/version-fixture" branch="$version_branch" bash -eu -c 'eval "$branch";exit 20' bash install;then exit 1;fi
printf '#!/bin/bash\nexit 19\n' >"$d/version-fixture"
if real="$d/version-fixture" branch="$version_branch" bash -eu -c 'eval "$branch";exit 20' bash --version;then exit 1;else [ "$?" = 19 ];fi
echo 'PASS: wrapper version probes preserve real stdout and exit code; install is not treated as a version probe.'
