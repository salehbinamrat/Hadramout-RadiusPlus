#!/bin/bash
# Called as the application user, not root. Never print config contents.
set -euo pipefail
umask 077
[ "$#" = 3 ] || exit 2
action=$1
app=$2
stage=$3
[ -d "$app" ] && [ -d "$stage" ] && [ "$app" != "$stage" ] || exit 1
check() {
  [ -f "$app/.env" ] && [ ! -L "$app/.env" ] && [ -r "$app/.env" ] || return 1
  [ -f "$app/ecosystem.config.js" ] && [ ! -L "$app/ecosystem.config.js" ] || return 1
  for part in frontend backend; do
    [ -d "$app/$part" ] && [ ! -L "$app/$part" ] && [ -d "$stage/$part" ] && [ ! -L "$stage/$part" ] || return 1
    [ -f "$app/$part/.env" ] && cmp -s "$app/.env" "$app/$part/.env" || return 1
  done
  # Next.js may load ignored overrides ahead of .env. Refuse rather than silently drop them.
  for dir in "$app" "$app/frontend" "$app/backend"; do
    for path in "$dir"/.env.*; do
      [ -e "$path" ] || [ -L "$path" ] || continue
      case "$(basename "$path")" in .env.example|.env.production.example) ;; *) return 1;; esac
    done
  done
  if [ -e "$app/INSTALLATION_INFO.txt" ] || [ -L "$app/INSTALLATION_INFO.txt" ]; then
    [ -f "$app/INSTALLATION_INFO.txt" ] && [ ! -L "$app/INSTALLATION_INFO.txt" ] && [ -r "$app/INSTALLATION_INFO.txt" ] || return 1
  fi
}
copy_private() {
  local src=$1 dst=$2 tmp
  [ ! -L "$dst" ] || return 1
  tmp=$(mktemp "$(dirname "$dst")/.hadramout-config.XXXXXX") || return 1
  if ! cat -- "$src" >"$tmp" || ! chmod 600 "$tmp" || ! mv -T -- "$tmp" "$dst"; then
    rm -f -- "$tmp"
    return 1
  fi
}
check
case "$action" in
  prepare)
    for file in .env backend/.env frontend/.env ecosystem.config.js; do
      copy_private "$app/$file" "$stage/$file"
    done
    ;;
  verify)
    for file in .env backend/.env frontend/.env ecosystem.config.js; do
      [ -f "$stage/$file" ] && [ ! -L "$stage/$file" ] && cmp -s "$app/$file" "$stage/$file" || exit 1
    done
    ;;
  finalize)
    # Recheck unchanged config after the build; do not install a mismatched build.
    for file in .env backend/.env frontend/.env ecosystem.config.js; do
      [ -f "$stage/$file" ] && [ ! -L "$stage/$file" ] && cmp -s "$app/$file" "$stage/$file" || exit 1
    done
    if [ -f "$app/INSTALLATION_INFO.txt" ]; then
      copy_private "$app/INSTALLATION_INFO.txt" "$stage/INSTALLATION_INFO.txt"
    fi
    for part in frontend backend; do
      out="$stage/$part/.next/standalone/$part"
      [ -d "$out" ] && [ ! -L "$out" ] || exit 1
      copy_private "$stage/$part/.env" "$out/.env"
    done
    ;;
  *) exit 2;;
esac
