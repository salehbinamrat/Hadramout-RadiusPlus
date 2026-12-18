#!/bin/bash
# Read-only origin validation, shared by the privileged worker and executable regression tests.
set -euo pipefail
[ "$#" = 1 ] || exit 2
reject() { echo 'Hadramout update refused: Git origin is missing or not approved' >&2; exit 1; }
origin=$(git -C "$1" remote get-url --all origin 2>/dev/null) || reject
case "$origin" in
  https://github.com/salehbinamrat/Hadramout-RadiusPlus|https://github.com/salehbinamrat/Hadramout-RadiusPlus.git|git@github.com:salehbinamrat/Hadramout-RadiusPlus|git@github.com:salehbinamrat/Hadramout-RadiusPlus.git|ssh://git@github.com/salehbinamrat/Hadramout-RadiusPlus|ssh://git@github.com/salehbinamrat/Hadramout-RadiusPlus.git) ;;
  *) reject;;
esac
