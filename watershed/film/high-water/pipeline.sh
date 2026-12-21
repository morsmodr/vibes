#!/bin/sh
# A single short benchmark on a real, validated one-dam study.
set -eu
out=$1
seed=$2
shot=$3
time=$4
here=$PWD
python=/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13
test ! -e "$out" || exit 2
node film/high-water/snapshot.mjs "$seed" "$out" "$shot" "$time"
"$python" film/high-water/pack_reach.py "$out"
mkdir "$out/replay"
node --experimental-strip-types --no-warnings film/scene/replay.mjs "$PWD" "$out/replay" "$out"
blender --background --factory-startup --python-exit-code 1 --python "$here/film/high-water/bench.py" -- "$out" "$out-bench" "$here/film/scene/blender.py"
"$python" film/scene/develop.py "$out-bench" eevee
