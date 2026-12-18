#!/usr/bin/env bash
# Fail early: missing historical fixture commits are not evidence of a passing upgrade.
set -euo pipefail
# Checkout's temporary HOME is not retained by subsequent container steps.
# Trust only the exact disposable CI checkout, never a wildcard or production path.
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${GITHUB_REPOSITORY:-}" = salehbinamrat/Hadramout-Radius2 ] || exit 2
root=$(pwd -P)
[ -n "${GITHUB_WORKSPACE:-}" ] && [ "$root" = "$(realpath "$GITHUB_WORKSPACE")" ] && [ -d "$root/.git" ] || exit 2
git_ci() { git -c "safe.directory=$root" -C "$root" "$@"; }
# Distinguish checkout access errors from a genuinely absent commit.
git_ci rev-parse --verify HEAD
[ "$(git_ci rev-parse --is-shallow-repository)" = false ] || { echo '::error::Full history required'; exit 1; }
mode="${1:?runtime, independent-runtime, legacy, or current-host}"
case "$mode" in
  runtime) refs=(6a8104a611262669222a7cf8bb647d1cf0716038) ;;
  independent-runtime|independent-reboot) refs=(3cb06bde855b81ae76a30c7da3f6f982a05fa25f) ;;
  legacy) refs=(6a8104a611262669222a7cf8bb647d1cf0716038 44e86965c5b95971086913b28f897bf9bc97226d 2c24ca2490471ad76e6a59f80472c0f14aaafd84) ;;
  current-host) refs=(c1c75d94aa2f25acd2f2414c9eb381040a3c5414 f60bb83f51360eeedb711c43bfbec4a3f885ae9f) ;;
  *) echo 'Invalid fixture mode' >&2; exit 2 ;;
esac
missing=0
for commit in "${refs[@]}"; do
  if ! git_ci cat-file -e "$commit^{commit}"; then
    echo "::error::Required historical lab commit is absent: $commit ($mode). An independently qualified Radius2 baseline is required."
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  echo 'BLOCKED: no upgrade evidence; do not merge or publish based on this run.' >&2
  exit 1
fi
if [[ "$mode" = independent-* ]]; then
  git_ci merge-base --is-ancestor "${refs[0]}" HEAD
  [ "$(git_ci rev-parse HEAD)" != "${refs[0]}" ]
fi
echo "PASS: all required fixture commits exist ($mode); the actual lab must still run."
