#!/bin/sh
set -eu
root=$1
py=/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13
for test in pass return; do
 for shape in wide tall; do
  count=0
  while test ! -e "$root/$test-$shape.mp4"; do
    sleep 4
    count=$((count+1))
    test "$count" -lt 300
  done
  "$py" -B film/high-water/motion/finish_tests.py "$root" "$shape" "$test-short"
 done
done
