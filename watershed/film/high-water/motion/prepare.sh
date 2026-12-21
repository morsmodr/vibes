#!/bin/sh
# One immutable atlas per rail. Nothing rendered until receipt passes.
set -eu
root=$1
py=/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13
base=film/high-water
if ! test -e "$root/WATER-VII"; then
  mkdir "$root"
  touch "$root/WATER-VII"
fi
mkdir -p "$root/receipts"
for spec in '0 1.5 20280403' '1 6.6 20280403' '2 9.2 20280403' '3 13.4 20280403' '4 16 20280403' '5 19.8 7668520166' '6 23.6 7668520166' '7 26.6 7668520166' '8 31.5 7668520166' '9 33.4 7668520166'; do
 set -- $spec
 out=$root/base-$1
 if test -e "$out/done"; then continue; fi
 test ! -e "$out"
 python3 -c 'import shutil,sys; assert shutil.disk_usage(sys.argv[1]).free > 5*1024**3' "$root"
 python3 "$base/lock.py" node "$base/snapshot.mjs" "$3" "$out" "$1" "$2" wide
 "$py" "$base/pack_reach.py" "$out"
 node --experimental-strip-types --no-warnings film/scene/replay.mjs "$PWD" "$root/receipts" "$out"
 touch "$out/done"
done
