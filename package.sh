#!/bin/sh
# Builds the zip for the Chrome Web Store, holding only what the extension loads.
set -e
cd "$(dirname "$0")"
version=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' manifest.json)
out="dist/xift-$version.zip"
mkdir -p dist
rm -f "$out"
zip -q -X "$out" manifest.json popup.html popup.js offscreen.html \
  icons/icon-16.png icons/icon-32.png icons/icon-48.png icons/icon-128.png \
  src/*.js src/*.css \
  vendor/ort/ort.wasm.min.mjs vendor/ort/ort-wasm-simd-threaded.mjs vendor/ort/ort-wasm-simd-threaded.wasm vendor/ort/SOURCE.txt \
  model/model_quantized.onnx model/vocab.txt model/SOURCE.txt
echo "$out"
