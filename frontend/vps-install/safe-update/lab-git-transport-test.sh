#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/lab-git-transport.sh"
d=$(mktemp -d);trap 'rm -rf -- "$d"' EXIT
real=$(command -v git)
git init --quiet -b main "$d/src"
git -C "$d/src" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm init
git clone --quiet --bare "$d/src" "$d/mirror.git"
git config --file "$d/transport.gitconfig" --add safe.directory "$d/mirror.git"
canonical=https://github.com/salehbinamrat/Hadramout-RadiusPlus.git
g(){ lab_git_dispatch "$real" "$d/mirror.git" "$@"; }
g -c http.followRedirects=false -c fetch.fsckObjects=true clone --no-checkout --single-branch --branch main "$canonical" "$d/clone"
[ "$(g -C "$d/clone" remote get-url --all origin)" = "$canonical" ]
g -C "$d/clone" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
[ "$(g -C "$d/clone" rev-parse refs/remotes/origin/main)" = "$(git -C "$d/src" rev-parse HEAD)" ]
if g clone --no-checkout --single-branch --branch main https://example.invalid/other.git "$d/wrong"; then exit 1; fi
if g -C "$d/clone" push origin main; then exit 1; fi
g -C "$d/clone" remote set-url origin "$d/mirror.git"
if g -C "$d/clone" fetch --quiet origin refs/heads/main:refs/remotes/origin/main; then exit 1; fi
echo 'PASS: canonical clone/fetch via fixture and refusal of alternate source and push.'

# CI also executes this under sudo to reproduce actual root-owned mirror and
# unprivileged service process with cleared environment, without changing host git.
if [ "${1:-}" = --root-owned ]; then
  [ "$(id -u)" = 0 ] || exit 2
  chmod 755 "$d"
  find "$d/mirror.git" -type f -exec chmod 444 {} +
  find "$d/mirror.git" -type d -exec chmod 555 {} +
  chmod 444 "$d/transport.gitconfig"
  install -m 644 "$(dirname "$0")/lab-git-transport.sh" "$d/dispatch.sh"
  mkdir "$d/unprivileged"; chown nobody:nogroup "$d/unprivileged"
  # Reproduce the hosted runner's inaccessible current directory explicitly.
  mkdir -m 700 "$d/runner-private"
  (
  cd "$d/runner-private"
  runuser -u nobody -- env -i HOME="$d/unprivileged" PATH=/usr/bin:/bin GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ALLOW_PROTOCOL=https:file bash -eu -c '
    test ! -x "$1/runner-private"
    cd "$HOME"
    source "$1/dispatch.sh"
    real=$2; canonical=$3
    lab_git_dispatch "$real" "$1/mirror.git" -c http.followRedirects=false -c fetch.fsckObjects=true clone --no-checkout --single-branch --branch main "$canonical" "$1/unprivileged/clone"
    [ "$("$real" -C "$1/unprivileged/clone" remote get-url --all origin)" = "$canonical" ]
    lab_git_dispatch "$real" "$1/mirror.git" -C "$1/unprivileged/clone" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
    [ "$("$real" -C "$1/unprivileged/clone" rev-parse refs/remotes/origin/main)" = "$4" ]
    test ! -w "$1/mirror.git"
    test ! -w "$1/transport.gitconfig"
    test ! -w "$1/dispatch.sh"
    [ "$GIT_CONFIG_GLOBAL" = /dev/null ]
  ' bash "$d" "$real" "$canonical" "$(git -C "$d/src" rev-parse HEAD)"
  )
  echo 'PASS: private runner cwd reproduced, root-owned read-only mirror accessible by unprivileged worker; Git config stays scoped.'
fi
