#!/bin/bash
# The caller persists the journal before stopping services or changing paths.
set -euo pipefail
[ "$#" = 4 ] || exit 2
action=$1
app=$2
stage=$3
previous=$4
# The paths are from the root-owned supervisor, not the HTTP request.
[ "$app" != "$stage" ] && [ "$app" != "$previous" ] && [ "$stage" != "$previous" ] || exit 2
case "$action" in
  apply)
    [ -d "$app" ] && [ ! -L "$app" ] && [ -d "$stage" ] && [ ! -L "$stage" ] && [ ! -e "$previous" ] || exit 1
    mv -T -- "$app" "$previous"
    mv -T -- "$stage" "$app"
    ;;
  restore)
    if [ -d "$previous" ] && [ ! -L "$previous" ]; then
      if [ -e "$app" ]; then
        [ -d "$app" ] && [ ! -L "$app" ] && [ ! -e "$stage" ] || exit 1
        mv -T -- "$app" "$stage"
      fi
      mv -T -- "$previous" "$app"
    fi
    [ -d "$app" ] && [ ! -L "$app" ]
    ;;
  *) exit 2;;
esac
