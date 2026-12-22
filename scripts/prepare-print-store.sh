#!/bin/bash
set -euo pipefail
[[ $EUID == 0 && $# == 0 ]] || exit 2
root=$(cd "$(dirname "$0")/.." && pwd -P)
for parent in /var/data /var/data/salfanet; do
    [[ -d $parent && ! -L $parent && $(stat -c %u "$parent") == 0 ]] &&
        (( (8#$(stat -c %a "$parent") & 022) == 0 )) || exit 1
done
store=/var/data/salfanet/print-jobs
if [[ ! -e $store && ! -L $store ]]; then
    install -d -m 700 -o salfanet -g "$(id -gn salfanet)" "$store"
fi
cd /
runuser -u salfanet -- env -i PATH=/usr/bin:/bin node --input-type=module - --installed <"$root/scripts/preserve-print-jobs.mjs"
