#!/usr/bin/env bash
# ==============================================================================
# Hadramout-Radius2 — Field Verification 04: Build All 5 Flutter Android APKs
# Usage:
#   API_BASE_URL="https://radius.example.com" ./04-build-flutter-5-apks.sh
# Outputs signed/release APKs and SHA256SUMS.txt into dist/mobile-apks/
# ==============================================================================
set -euo pipefail

if ! command -v flutter >/dev/null 2>&1; then
  echo "[ERROR] Flutter SDK is not installed or not in PATH." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
OUT_DIR="${REPO_ROOT}/dist/mobile-apks"
API_BASE_URL="${API_BASE_URL:-}"

mkdir -p "${OUT_DIR}"

APPS=(
  "admin_app"
  "agent_app"
  "collector_app"
  "customer_app"
  "technician_app"
)

echo "=== Flutter Environment ==="
flutter --version

echo "=== Running shared_ui Tests ==="
(cd "${REPO_ROOT}/mobile/shared_ui" && flutter pub get && flutter test)

for app in "${APPS[@]}"; do
  echo "=== Building ${app} (release APK) ==="
  APP_DIR="${REPO_ROOT}/mobile/${app}"
  (
    cd "${APP_DIR}"
    flutter pub get
    if [[ -n "${API_BASE_URL}" ]]; then
      flutter build apk --release --dart-define="API_BASE_URL=${API_BASE_URL}"
    else
      flutter build apk --release
    fi
  )
  APK_SRC="${APP_DIR}/build/app/outputs/flutter-apk/app-release.apk"
  APK_DST="${OUT_DIR}/hadramout-radius2-${app}-release.apk"
  cp "${APK_SRC}" "${APK_DST}"
  echo "[OK] Built ${APK_DST}"
done

echo "=== Generating SHA-256 Checksums ==="
(cd "${OUT_DIR}" && sha256sum hadramout-radius2-*-release.apk > SHA256SUMS.txt)
cat "${OUT_DIR}/SHA256SUMS.txt"

echo "[PASS] All 5 Flutter APKs built successfully in ${OUT_DIR}."
