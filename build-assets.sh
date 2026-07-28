#!/usr/bin/env bash
# Regenerate every raster icon from brand/paw-icon.svg.
#
# The SVG is the source of truth; nothing here is hand-edited. Run this after
# changing it, then commit the regenerated PNGs — they are checked in so
# neither the web build nor the extension build needs a rasteriser.
#
#   ./build-assets.sh
#
# NOTE: apps/web/public/icon-192.png and icon-512.png are the ORIGINAL
# hand-authored "D" artwork. They are deliberately not touched, not
# regenerated, and not referenced by the app any more — kept only so the
# original is never lost.
#
# Requires rsvg-convert  (brew install librsvg)
set -euo pipefail
cd "$(dirname "$0")"

command -v rsvg-convert >/dev/null || {
  echo "rsvg-convert not found — brew install librsvg" >&2
  exit 1
}

SRC=brand/paw-icon.svg
WEB=apps/web/public
EXT=apps/extension/src/static

render() { # size out
  rsvg-convert -w "$1" -h "$1" "$SRC" -o "$2"
  printf '  %-46s %sx%s\n' "$2" "$1" "$1"
}

echo "Web app:"
render 512 "$WEB/app-icon-512.png"   # PWA install + maskable
render 192 "$WEB/app-icon-192.png"   # PWA install
render 180 "$WEB/apple-touch-icon.png"
render 32 "$WEB/favicon-32.png"
render 16 "$WEB/favicon-16.png"
cp "$SRC" "$WEB/favicon.svg"
printf '  %-46s vector\n' "$WEB/favicon.svg"

echo "Extension:"
# 16/32 are the toolbar button; 48/128 are chrome://extensions and the store.
render 16 "$EXT/icon-16.png"
render 32 "$EXT/icon-32.png"
render 48 "$EXT/icon-48.png"
render 128 "$EXT/icon-128.png"

echo "Done."
