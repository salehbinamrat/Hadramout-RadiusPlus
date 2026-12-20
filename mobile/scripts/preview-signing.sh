#!/usr/bin/env bash
# Only an isolated CI preview. No release credentials or repository secrets.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PREVIEW_APK:-}" == true ]]
umask 077
android="$1/android"
test ! -e "$android/key.properties"
key="$RUNNER_TEMP/preview.p12"
export PREVIEW_PASSWORD="$(openssl rand -hex 24)"
keytool -genkeypair -noprompt -keystore "$key" -storetype PKCS12 -alias preview \
  -storepass:env PREVIEW_PASSWORD -keyalg RSA -keysize 3072 -validity 365 \
  -dname 'CN=Hadramout RadiusPlus Test Only'
printf 'PREVIEW_APK=true\nstoreFile=%s\nstorePassword=%s\nkeyAlias=preview\nkeyPassword=%s\n' \
  "$key" "$PREVIEW_PASSWORD" "$PREVIEW_PASSWORD" > "$android/key.properties"
keytool -exportcert -keystore "$key" -alias preview -storepass:env PREVIEW_PASSWORD |
  sha256sum | cut -d ' ' -f 1 > "$RUNNER_TEMP/release-cert.sha256"
