#!/usr/bin/env bash
# Test-only Git transport. Never sourced by production code.
lab_git_dispatch() {
  local real=$1 mirror=$2
  shift 2
  local canonical=https://github.com/salehbinamrat/Hadramout-RadiusPlus.git
  local -a prefix=() original=("$@")
  while [ "$#" -ge 2 ]; do
    case "$1" in -C|-c) prefix+=("$1" "$2");shift 2;; *) break;; esac
  done
  case "${1:-}" in
    clone)
      # Exact clone contract used by bootstrap and the root supervisor.
      [ "$#" = 7 ] && [ "$2" = --no-checkout ] && [ "$3" = --single-branch ] &&
      [ "$4" = --branch ] && [ "$5" = main ] && [ "$6" = "$canonical" ] && [ -n "$7" ] || return 2
      ;;
    fetch)
      [ "$#" = 4 ] && [ "$2" = --quiet ] && [ "$3" = origin ] &&
      [ "$4" = refs/heads/main:refs/remotes/origin/main ] || return 2
      [ "$("$real" "${prefix[@]}" remote get-url --all origin)" = "$canonical" ] || return 2
      ;;
    push|send-pack) return 2 ;;
    *) "$real" "${original[@]}"; return $? ;;
  esac
  # Scoped to this clone/fetch invocation; remote get-url still returns canonical.
  # upload-pack does not reliably inherit -c safe.directory across the local
  # transport boundary. Scope a dedicated fixture config to this invocation.
  local config="${mirror%/*}/transport.gitconfig"
  [ -f "$config" ] && [ ! -L "$config" ] || return 2
  GIT_CONFIG_GLOBAL="$config" "$real" -c "url.file://$mirror.insteadOf=$canonical" "${original[@]}"
}
