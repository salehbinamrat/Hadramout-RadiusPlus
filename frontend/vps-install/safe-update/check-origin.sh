#!/bin/bash
# Read-only origin validation, shared by the privileged worker and executable regression tests.
set -euo pipefail
[ "$#" = 1 ] || exit 2
reject() { echo 'Hadramout update refused: Git origin is missing or not approved' >&2; exit 1; }
origin=$(git -C "$1" remote get-url --all origin 2>/dev/null) || reject
case "$origin" in
  https://github.com/salehbinamrat/Hadramout-Radius2|https://github.com/salehbinamrat/Hadramout-Radius2.git|git@github.com:salehbinamrat/Hadramout-Radius2|git@github.com:salehbinamrat/Hadramout-Radius2.git|ssh://git@github.com/salehbinamrat/Hadramout-Radius2|ssh://git@github.com/salehbinamrat/Hadramout-Radius2.git) ;;
  *) reject;;
esac
