#!/bin/bash
# Run only on the publisher's trusted workstation. No uploads and no Git changes.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd -P)
source "$root/frontend/vps-install/radiusplus-authorization.sh"
usage() {
    echo 'bash scripts/radiusplus-publisher.sh init KEY_DIR | authorize KEY_DIR TRANSFER_DIR | check TRANSFER_DIR SHA256' >&2
    exit 2
}
outside() {
    [[ "$1" = /* && ! -L "$1" ]] || usage
    local path
    path=$(realpath -m -- "$1")
    [[ "$path" != "$root" && "$path" != "$root/"* && "$path" != /var/www/* ]] || usage
    printf '%s\n' "$path"
}
case "${1:-}" in
  init)
    [[ $# = 2 ]] || usage
    keys=$(outside "$2")
    mkdir -m 700 -- "$keys"
    echo 'اختر عبارة مرور قوية واحفظها منفصلة. أدخلها مجددًا عند استخراج المفتاح العام.'
    openssl genpkey -algorithm Ed25519 -aes-256-cbc -out "$keys/publisher-private.pem"
    openssl pkey -in "$keys/publisher-private.pem" -pubout -out "$keys/publisher.pem"
    printf 'SHA256  %s\n' "$(rp_public_pin "$keys/publisher.pem")"
    ;;
  authorize)
    [[ $# = 3 ]] || usage
    keys=$(outside "$2")
    out=$(outside "$3")
    [[ "$out" != "$keys/"* && -d "$keys" && $(stat -c '%u:%a' "$keys") = "$EUID:700" ]]
    private="$keys/publisher-private.pem"
    [[ -f "$private" && ! -L "$private" && $(stat -c '%u:%a' "$private") = "$EUID:600" ]]
    grep -Fqx -- '-----BEGIN ENCRYPTED PRIVATE KEY-----' "$private"
    pin=$(rp_public_pin "$keys/publisher.pem")
    commit=$(git -C "$root" rev-parse HEAD)
    [[ "$commit" = "$(git -C "$root" rev-parse refs/remotes/origin/main)" ]]
    expires=$(( $(date +%s) + 604800 ))
    work=$(mktemp -d)
    trap 'rm -rf -- "$work"' EXIT
    rp_authorization_message "$root" "$commit" "$pin" "$expires" >"$work/permit"
    echo "إذن تثبيت المشرف فقط، صالح سبعة أيام للإيداع $commit"
    openssl pkeyutl -sign -inkey "$private" -rawin -in "$work/permit" -out "$work/install.sig"
    mkdir -m 700 -- "$out"
    install -m 600 "$keys/publisher.pem" "$work/install.sig" "$out/"
    printf '%s\n' "$expires" >"$out/expires"
    rp_verify_authorization "$out" "$pin" "$root" "$commit"
    echo "انقل مجلد الإذن وحده. تحقق من هذه البصمة عبر قناة مستقلة."
    echo "SHA256  $pin"
    ;;
  check)
    [[ $# = 3 ]] || usage
    rp_verify_authorization "$2" "$3" "$root" "$(git -C "$root" rev-parse HEAD)"
    echo 'تطابق إذن التثبيت مع النسخة والمفتاح العام.'
    ;;
  *) usage ;;
esac
