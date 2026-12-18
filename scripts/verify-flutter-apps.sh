#!/bin/bash
set -euo pipefail

# Verifies all 5 Hadramout RADIUS Flutter applications + shared_ui:
# 1. Offline bundled Cairo fonts + OFL-Cairo.txt license presence
# 2. flutter pub get, flutter analyze, and flutter test (REQUIRED unless --fonts-only is passed)
#
# Exit codes:
#   0 = All requested checks passed
#   1 = Verification/build/test failure
#   2 = BLOCKED: Flutter SDK not installed (never reports false success)

FONTS_ONLY=0
if [[ "${1:-}" == "--fonts-only" ]]; then
  FONTS_ONLY=1
fi

ROOT_DIR="${ROOT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
APPS=(admin_app agent_app collector_app customer_app technician_app)

echo "=== Verifying bundled offline Cairo fonts across all 5 Flutter apps ==="
for app in "${APPS[@]}"; do
  FONT_DIR="$ROOT_DIR/mobile/$app/assets/fonts"
  for f in Cairo-Regular.ttf Cairo-Medium.ttf Cairo-SemiBold.ttf Cairo-Bold.ttf OFL-Cairo.txt; do
    if [[ ! -f "$FONT_DIR/$f" ]]; then
      echo "ERROR: Missing $FONT_DIR/$f" >&2
      exit 1
    fi
  done
  echo "  [OK] $app fonts & OFL-Cairo.txt verified"
done

if [[ "$FONTS_ONLY" -eq 1 ]]; then
  echo "Font-only check passed (--fonts-only). Flutter analyze/test were NOT run."
  exit 0
fi

if ! command -v flutter >/dev/null 2>&1; then
  echo "BLOCKED: Flutter SDK not found in PATH; flutter pub get / analyze / test were NOT executed." >&2
  exit 2
fi

echo "=== Checking mobile/shared_ui ==="
(
  cd "$ROOT_DIR/mobile/shared_ui"
  flutter pub get
  flutter analyze --no-fatal-infos
  if [[ -d test ]]; then
    flutter test
  fi
)

for app in "${APPS[@]}"; do
  echo "=== Checking mobile/$app ==="
  (
    cd "$ROOT_DIR/mobile/$app"
    flutter pub get
    flutter analyze --no-fatal-infos
    if [[ -d test ]]; then
      flutter test
    fi
  )
done

echo "ALL shared_ui + 5 Flutter apps passed verification."
