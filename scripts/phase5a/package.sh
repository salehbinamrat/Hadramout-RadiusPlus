#!/bin/bash
# Linux x64 bundle for a disposable guest. No checkout credentials or runner environment.
set -Eeuo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${GITHUB_REPOSITORY:-} == salehbinamrat/Hadramout-RadiusPlus && $EUID != 0 &&
   $PWD == "${GITHUB_WORKSPACE:?}" && $(git rev-parse HEAD) == "${GITHUB_SHA:?}" ]] || exit 2
git diff --exit-code HEAD -- >/dev/null
dir=${RUNNER_TEMP:?}/phase5a
mkdir -m 700 "$dir"
export NEXT_TELEMETRY_DISABLED=1
export DATABASE_URL=mysql://build:build@127.0.0.1:1/build
export NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT=$GITHUB_SHA
export NEXTAUTH_URL=http://127.0.0.1 SERVER_API_URL=http://127.0.0.1:3001
export NEXTAUTH_SECRET="$(openssl rand -hex 32)" CRON_SECRET="$(openssl rand -hex 32)"
pnpm install --frozen-lockfile
pnpm --filter @salfanet/shared-types build
pnpm --filter @salfanet/backend exec prisma generate
for part in backend frontend; do
  pnpm --filter "@salfanet/$part" build
  output="$part/.next/standalone/$part"
  test -f "$output/server.js"
  mkdir -p "$output/.next" "$output/public"
  cp -a "$part/.next/static" "$output/.next/"
  if [[ -d $part/public ]]; then cp -a "$part/public/." "$output/public/"; fi
done
# Preserve relative pnpm links and Prisma engines. Stage only the runtime inputs.
mkdir -p "$dir/tools"
install -m755 "$(command -v node)" "$dir/tools/node"
npm install --prefix "$dir/tools" pm2@6.0.8 --no-audit --no-fund
printf '%s\n' "$GITHUB_SHA" > "$dir/tools/revision"
# The recovery worker verifies the restored Git HEAD. Bundle a shallow
# snapshot of this exact checkout without remotes, hooks or runner config.
git clone --bare --no-local --quiet --depth 1 . "$dir/tools/revision.git"
snapshot=(git --git-dir="$dir/tools/revision.git")
"${snapshot[@]}" remote remove origin
[[ $("${snapshot[@]}" rev-parse HEAD) == "$GITHUB_SHA" ]]
"${snapshot[@]}" config core.bare false
tar --exclude='.env' --exclude='.env.*' --exclude='.npmrc' --exclude='.git' \
    --exclude='*/.next/cache' --exclude='*/.next/trace' \
    -cf "$dir/payload.tar" scripts/phase5a deploy/ecosystem.config.js package.json pnpm-workspace.yaml packages \
    node_modules backend frontend/.next/standalone frontend/vps-install/safe-update \
    frontend/vps-install/{common,install-pm2,pm2-readiness}.sh \
    -C "$dir" tools
# The runner extracts the archive only into a new staging tree.
test "$(stat -c %s "$dir/payload.tar")" -gt 0
du -h "$dir/payload.tar"
