#!/bin/bash
# Run only on the publisher's trusted workstation. No uploads and no Git changes.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd -P)
source "$root/frontend/vps-install/radiusplus-authorization.sh"
usage() {
    echo 'bash scripts/radiusplus-publisher.sh init KEY_DIR | authorize KEY_DIR TRANSFER_DIR | check TRANSFER_DIR SHA256' >&2
    echo 'bash scripts/radiusplus-publisher.sh release KEY_DIR BASE_SHA --lab-accepted TARGET_SHA NOTES_FILE NEW_DIR' >&2
    echo 'For the qualified AirMAX transition only, replace --lab-accepted with --airmax-24-to-25-lab-accepted.' >&2
    exit 2
}
outside() {
    [[ "$1" = /* && ! -L "$1" ]] || usage
    local path
    path=$(realpath -m -- "$1")
    [[ "$path" != "$root" && "$path" != "$root/"* && "$path" != /var/www/* ]] || usage
    printf '%s\n' "$path"
}
prepare_paths() {
    keys=$(outside "$1")
    out=$(outside "$2")
    [[ "$out" != "$keys/"* && -d "$keys" && $(stat -c '%u:%a' "$keys") = "$EUID:700" ]]
    private="$keys/publisher-private.pem"
    [[ -f "$private" && ! -L "$private" && $(stat -c '%u:%a' "$private") = "$EUID:600" ]]
    grep -Fqx -- '-----BEGIN ENCRYPTED PRIVATE KEY-----' "$private"
    pin=$(rp_public_pin "$keys/publisher.pem")
    [[ ! -e "$out" && ! -L "$out" ]]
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
  authorize|authorize-installed)
    if [[ $1 == authorize ]]; then
        [[ $# = 3 ]] || usage
        source_dir=$root
    else
        [[ $# = 5 && "$4" = /* && "$5" =~ ^[0-9a-f]{40}$ ]] || usage
        source_dir=$4
    fi
    prepare_paths "$2" "$3"
    commit=$(git -C "$root" rev-parse HEAD)
    [[ "$commit" = "$(git -C "$root" rev-parse refs/remotes/origin/main)" ]]
    if [[ $1 == authorize-installed ]]; then
        git -C "$root" merge-base --is-ancestor "$5" "$commit"
        [[ $(git -C "$source_dir" rev-parse HEAD) = "$5" ]]
        commit=$5
    fi
    expires=$(( $(date +%s) + 604800 ))
    work=$(mktemp -d)
    trap 'rm -rf -- "$work"' EXIT
    rp_authorization_message "$source_dir" "$commit" "$pin" "$expires" >"$work/permit"
    echo "إذن تثبيت المشرف فقط، صالح سبعة أيام للإيداع $commit"
    openssl pkeyutl -sign -inkey "$private" -rawin -in "$work/permit" -out "$work/install.sig"
    mkdir -m 700 -- "$out"
    install -m 600 "$keys/publisher.pem" "$work/install.sig" "$out/"
    printf '%s\n' "$expires" >"$out/expires"
    rp_verify_authorization "$out" "$pin" "$source_dir" "$commit"
    echo "انقل مجلد الإذن وحده. تحقق من هذه البصمة عبر قناة مستقلة."
    echo "SHA256  $pin"
    ;;
  release)
    [[ $# = 7 && ( "$4" = --lab-accepted || "$4" = --airmax-24-to-25-lab-accepted ) ]] || usage
    prepare_paths "$2" "$7"
    notes=$(outside "$6")
    [[ "$notes" != "$keys/"* && -f "$notes" ]] || usage
    cd "$root"
    export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_NO_REPLACE_OBJECTS=1
    unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
    work=$(mktemp -d)
    trap 'rm -rf -- "$work"' EXIT
    node --experimental-strip-types scripts/prepare-publisher-release.mjs "$3" "$4" "$5" "$pin" "$notes" "$work"
    echo 'طابق البصمات وملاحظات النشر مع نتيجة المختبر قبل إدخال عبارة المرور. ألغِ العملية عند أي اختلاف.'
    openssl pkeyutl -sign -inkey "$private" -rawin -in "$work/message" -out "$work/signature"
    manifest=hadramout-server-update.json
    node -e '
      const fs=require("node:fs"), dir=process.argv[1];
      const data=JSON.parse(fs.readFileSync(dir+"/unsigned.json","utf8"));
      data.signature=fs.readFileSync(dir+"/signature").toString("base64");
      fs.writeFileSync(dir+"/"+process.argv[2],JSON.stringify(data,null,2)+"\n",{flag:"wx",mode:0o600});
    ' "$work" "$manifest"
    node --experimental-strip-types scripts/verify-publisher-release.mjs "$3" "$keys/publisher.pem" "$work/$manifest"
    mkdir -m 700 -- "$out"
    install -m 600 "$work/$manifest" "$out/$manifest"
    sha256sum -- "$out/$manifest"
    echo 'تم إعداد البيان محليًا. لم ينشر البرنامج إصدارًا أو وسمًا.'
    ;;
  check)
    [[ $# = 3 ]] || usage
    rp_verify_authorization "$2" "$3" "$root" "$(git -C "$root" rev-parse HEAD)"
    echo 'تطابق إذن التثبيت مع النسخة والمفتاح العام.'
    ;;
  *) usage ;;
esac
