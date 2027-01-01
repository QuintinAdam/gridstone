#!/usr/bin/env bash
# Packages the native macOS Gridstone shell into dist/Gridstone.app.
#
# Usage:
#   ./scripts/bundle-macos-app.sh               # compiles shell + bundles dist/Gridstone.app
#   ./scripts/bundle-macos-app.sh --skip-build  # re-packages existing desktop/macos/build/gridstone-shell
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SHELL_BIN="$ROOT/desktop/macos/build/gridstone-shell"
DIST_DIR="$ROOT/dist"
APP_BUNDLE="$DIST_DIR/Gridstone.app"
ICON_MASTER_PNG="$ROOT/assets/app-icon-1024.png"
APP_VERSION="${GRIDSTONE_VERSION:-0.1.0}"
SKIP_BUILD=0

if [[ ! "$APP_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.-]+)?$ ]]; then
  echo "error: invalid GRIDSTONE_VERSION '$APP_VERSION' (expected semver like 0.1.0 or 0.1.0-beta.1)" >&2
  exit 1
fi

if [[ "${1:-}" == "--skip-build" ]]; then
  SKIP_BUILD=1
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: bundle-macos-app.sh must run on macOS" >&2
  exit 1
fi

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  "$ROOT/scripts/build-macos-shell.sh" "$SHELL_BIN"
elif [[ ! -x "$SHELL_BIN" ]]; then
  echo "error: $SHELL_BIN not found (run without --skip-build first)" >&2
  exit 1
fi

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gridstone-app-bundle.XXXXXX")"
cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

STAGE_BUNDLE="$WORK_DIR/Gridstone.app"
mkdir -p "$STAGE_BUNDLE/Contents/MacOS" "$STAGE_BUNDLE/Contents/Resources"

cp "$SHELL_BIN" "$STAGE_BUNDLE/Contents/MacOS/Gridstone"
chmod 755 "$STAGE_BUNDLE/Contents/MacOS/Gridstone"

ICON_PLIST_ENTRY=""
if [[ -f "$ICON_MASTER_PNG" ]] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET_DIR="$WORK_DIR/AppIcon.iconset"
  ICNS_PATH="$WORK_DIR/AppIcon.icns"
  mkdir -p "$ICONSET_DIR"
  for sz in 16 32 128 256 512; do
    double=$((sz * 2))
    sips -z "$sz" "$sz" "$ICON_MASTER_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
    sips -z "$double" "$double" "$ICON_MASTER_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET_DIR" -o "$ICNS_PATH"
  cp "$ICNS_PATH" "$STAGE_BUNDLE/Contents/Resources/AppIcon.icns"
  ICON_PLIST_ENTRY=$'  <key>CFBundleIconFile</key>\n  <string>AppIcon</string>'
fi

cat > "$STAGE_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Gridstone</string>
  <key>CFBundleDisplayName</key>
  <string>Gridstone</string>
  <key>CFBundleIdentifier</key>
  <string>dev.gridstone.desktop</string>
  <key>CFBundleVersion</key>
  <string>${APP_VERSION}</string>
  <key>CFBundleShortVersionString</key>
  <string>${APP_VERSION}</string>
  <key>CFBundleExecutable</key>
  <string>Gridstone</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
${ICON_PLIST_ENTRY}
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.developer-tools</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key>
  <true/>
</dict>
</plist>
EOF

mkdir -p "$DIST_DIR"
rm -rf "$APP_BUNDLE"
mv "$STAGE_BUNDLE" "$APP_BUNDLE"

if command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "$APP_BUNDLE"
fi

echo "Bundled $APP_BUNDLE ($(du -sh "$APP_BUNDLE" | awk '{print $1}'))"
echo "Launch with: open \"$APP_BUNDLE\""
