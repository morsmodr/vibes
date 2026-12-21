#!/bin/sh
# Single study pose. Run under lock.py. Never use this as an animation loop.
set -eu
out=$1
seed=$2
shot=$3
time=$4
shape=${5:-wide}
python=/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13
test ! -e "$out" || exit 2
node film/high-water/snapshot.mjs "$seed" "$out" "$shot" "$time" "$shape"
"$python" film/high-water/pack_reach.py "$out"
mkdir "$out/replay"
node --experimental-strip-types --no-warnings film/scene/replay.mjs "$PWD" "$out/replay" "$out"
WATERSHED_EEVEE_LOOK=raking blender --background --factory-startup --python-exit-code 1 --python "$PWD/film/high-water/light.py" -- "$out" eevee
"$python" film/scene/develop.py "$out" eevee
