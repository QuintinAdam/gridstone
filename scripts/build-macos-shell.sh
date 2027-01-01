#!/usr/bin/env bash
# Compiles the native macOS Swift WKWebView + NSStatusItem shell in ~2-3s.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/desktop/macos/GridstoneApp.swift"
OUT_DIR="$ROOT/desktop/macos/build"
OUT_BIN="${1:-$OUT_DIR/gridstone-shell}"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: build-macos-shell.sh must run on macOS" >&2
  exit 1
fi

if ! command -v swiftc >/dev/null 2>&1; then
  echo "error: swiftc not found (install Xcode Command Line Tools)" >&2
  exit 1
fi

mkdir -p "$(dirname "$OUT_BIN")"
swiftc -O -parse-as-library \
  -framework AppKit \
  -framework WebKit \
  -framework UserNotifications \
  -framework Foundation \
  "$SRC" \
  -o "$OUT_BIN"
chmod 755 "$OUT_BIN"

SIZE="$(ls -lh "$OUT_BIN" | awk '{print $5}')"
echo "Built $OUT_BIN ($SIZE)"
