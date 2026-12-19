#!/bin/bash
# One-time permission to install the supervisor on a specific initial checkout.
# No server release, lab acceptance or permission to run the update worker.
# Shared with the offline publisher. All inputs are data, never sourced.
rp_public_pin() (
    set -euo pipefail
    local key=$1
    [[ -f "$key" && ! -L "$key" && $(stat -c %s "$key") -le 4096 ]] || return 1
    # Require exactly one canonical Ed25519 SubjectPublicKeyInfo PEM.
    openssl pkey -pubin -in "$key" -pubout 2>/dev/null | cmp -s - "$key" || return 1
    local der
    der=$(openssl pkey -pubin -in "$key" -outform DER | od -An -v -tx1 | tr -d ' \n')
    [[ "$der" =~ ^302a300506032b6570032100[0-9a-f]{64}$ ]] || return 1
    sha256sum < "$key" | cut -d' ' -f1
)

rp_authorization_message() (
    set -euo pipefail
    local source=$1 commit=$2 pin=$3 expires=$4 tree archive
    [[ "$commit" =~ ^[0-9a-f]{40}$ && "$pin" =~ ^[0-9a-f]{64}$ && "$expires" =~ ^[1-9][0-9]{9}$ ]] || return 1
    export GIT_NO_REPLACE_OBJECTS=1 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
    cd "$source"
    [[ $(git remote get-url --all origin) = https://github.com/salehbinamrat/Hadramout-RadiusPlus.git ]] || return 1
    [[ $(git rev-parse --is-shallow-repository) = false && $(git rev-parse HEAD) = "$commit" ]] || return 1
    [[ $(git symbolic-ref --short HEAD) = main ]] || return 1
    git merge-base --is-ancestor "$commit" refs/remotes/origin/main || return 1
    git diff --quiet --no-ext-diff HEAD -- || return 1
    git diff --cached --quiet --no-ext-diff || return 1
    tree=$(git rev-parse "$commit^{tree}")
    archive=$(git archive --format=tar "$commit" | sha256sum | cut -d' ' -f1)
    printf '%s\n' 'hadramout-initial-supervisor/v1' 'salehbinamrat/Hadramout-RadiusPlus' main \
        "$commit" "$tree" "$archive" "$pin" "$expires"
)

rp_verify_authorization() (
    set -euo pipefail
    local dir=$1 pin=$2 source=$3 commit=$4 expires now actual list
    [[ -d "$dir" && ! -L "$dir" && "$pin" =~ ^[a-f0-9]{64}$ ]] || return 1
    list=$(find "$dir" -mindepth 1 -maxdepth 1 -printf '%f\n' | LC_ALL=C sort)
    [[ "$list" = $'expires\ninstall.sig\npublisher.pem' ]] || return 1
    for file in expires install.sig publisher.pem; do
        [[ -f "$dir/$file" && ! -L "$dir/$file" ]] || return 1
    done
    actual=$(rp_public_pin "$dir/publisher.pem")
    [[ "$actual" = "$pin" && $(stat -c %s "$dir/install.sig") = 64 && $(stat -c %s "$dir/expires") = 11 ]] || return 1
    read -r expires <"$dir/expires" || return 1
    [[ "$expires" =~ ^[1-9][0-9]{9}$ ]] || return 1
    now=$(date +%s)
    (( expires > now && expires <= now + 604800 + 300 )) || return 1
    # Ed25519 requires a seekable input file for openssl pkeyutl.
    local tmp
    tmp=$(mktemp -d)
    trap 'rm -rf -- "$tmp"' EXIT
    rp_authorization_message "$source" "$commit" "$pin" "$expires" >"$tmp/message" || return 1
    openssl pkeyutl -verify -pubin -inkey "$dir/publisher.pem" -rawin -in "$tmp/message" \
        -sigfile "$dir/install.sig" >/dev/null
)
