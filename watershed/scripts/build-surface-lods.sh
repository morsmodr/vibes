#!/bin/sh
# Deterministically regenerate the 256x256 WebP progressive preview LODs (~62-82 KB per valley)
# from the full-resolution source JPEGs in src/view/surfaces/.
set -eu
cd "$(dirname "$0")/.."
mkdir -p src/view/surfaces/lod
for f in src/view/surfaces/*.jpg; do
  base="$(basename "$f" .jpg)"
  cwebp -quiet -q 82 -m 6 -resize 256 256 "$f" -o "src/view/surfaces/lod/${base}.webp"
done
