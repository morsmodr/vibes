#!/bin/sh
# Fails if the front page has grown past its size budget. Run by the publish workflow before anything is built.
# Usage: sh landing/budget.sh
cd "$(dirname "$0")" || exit 1
over=0
check() { # what, bytes, limit
  if [ "$2" -gt "$3" ]; then over=1; mark="OVER"; else mark="ok"; fi
  printf '%-5s %9d of %9d  %s\n' "$mark" "$2" "$3" "$1"
}
code=0; sound=0
for f in index.html style.css front.svg *.js media/*.js; do
  size=$(gzip -9c "$f" | wc -c)
  case $f in *sound.js) sound=$((sound + size));; *) code=$((code + size));; esac
done
check "code, compressed" "$code" 16000
check "sound code, compressed, loaded only when asked for" "$sound" 8000
check "fonts" "$(cat fonts/*.woff2 | wc -c)" 100000
for f in media/*.avif; do check "$f" "$(wc -c < "$f")" 300000; done
for f in media/*.jpg; do check "$f" "$(wc -c < "$f")" 700000; done
for f in media/*.mp4; do check "$f" "$(wc -c < "$f")" 17000000; done
exit $over
