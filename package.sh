#!/bin/sh
# Builds the zip for the Chrome Web Store, holding only what the extension loads.
set -e
cd "$(dirname "$0")"
version=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' manifest.json)
out="dist/xift-$version.zip"
mkdir -p dist
rm -f "$out"
zip -q -X "$out" manifest.json popup.html popup.js \
  icons/icon-16.png icons/icon-32.png icons/icon-48.png icons/icon-128.png \
  src/*.js src/*.css \
  docs/model/potion.bin docs/model/vocab.txt docs/model/SOURCE.txt
echo "$out"
