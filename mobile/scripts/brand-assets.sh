#!/usr/bin/env bash
# Renders the app icons, splash and notification icon from the brand mark (assets/brand/mark.svg:
# a receipt stub with a cut-out S and four teeth). Needs rsvg-convert and ImageMagick
# (brew install librsvg imagemagick). Run from mobile/: ./scripts/brand-assets.sh
set -euo pipefail
cd "$(dirname "$0")/.."

MARK_D=$(sed -E 's/.* d="([^"]+)".*/\1/' assets/brand/mark.svg)
SIGNAL='#ff602a'
INK='#202221'
PAPER='#f6f7f5'

# svg <out.png> <size> <background or none> <fill> <transform>
svg() {
  local out=$1 size=$2 background=$3 fill=$4 transform=$5
  local rect=''
  if [ none != "$background" ]; then rect="<rect width=\"128\" height=\"128\" fill=\"$background\"/>"; fi
  printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">%s<path transform="%s" fill="%s" fill-rule="evenodd" d="%s"/></svg>' \
    "$rect" "$transform" "$fill" "$MARK_D" | rsvg-convert -w "$size" -h "$size" -o "$out"
}

# The iOS icon (public/brand/app-icon.svg): full bleed, iOS rounds the corners. No transparency.
svg assets/icon.png 1024 "$SIGNAL" "$INK" 'translate(16 16)'
magick assets/icon.png -background "$SIGNAL" -alpha remove -alpha off assets/icon.png
# iOS dark icons keep transparency. Expo flattens tinted icons on white, so supply opaque black.
svg assets/icon-dark.png 1024 none "$SIGNAL" 'translate(16 16)'
svg assets/icon-tinted.png 1024 '#000000' '#ffffff' 'translate(16 16)'

# Android adaptive icon: the 65.4dp diagonal fits inside the 66dp circular safe zone of the
# 108dp canvas, on the signal orange set as backgroundColor in app.config.ts.
svg assets/adaptive-icon.png 1024 none "$INK" 'translate(30.4 30.4) scale(.7)'
svg assets/adaptive-icon-monochrome.png 1024 none '#ffffff' 'translate(30.4 30.4) scale(.7)'

# Splash: the mark, ink on the light grey and off-white on the dark one. Same safe zone, since
# Android 12+ crops the splash icon to a circle.
svg assets/splash-icon.png 1024 none "$INK" 'translate(30.4 30.4) scale(.7)'
svg assets/splash-icon-dark.png 1024 none "$PAPER" 'translate(30.4 30.4) scale(.7)'

# Android notification icon: a white silhouette, 20dp of the 24dp icon.
printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><path transform="translate(8 8) scale(.8333)" fill="#ffffff" fill-rule="evenodd" d="%s"/></svg>' \
  "$MARK_D" | rsvg-convert -w 96 -h 96 -o assets/notification-icon.png
