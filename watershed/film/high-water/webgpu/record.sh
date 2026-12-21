#!/bin/bash
# Run from the clean Water VII restoration. Everything is saved outside Git.
set -eu
set -o pipefail
out=${1:?Provide a local output directory}; shift
mkdir -p "$out"/{masters,qa,work,media}
out=$(cd "$out" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
test -f film/high-water/lock.py
test -f node_modules/vite/package.json
if [[ "$out/" == "$PWD/"* ]]; then echo "Choose an output outside the source tree" >&2; exit 2; fi
mkdir -p "$out/fonts"
cp "$here/index.html" "$here/overlay.html" "$out/"
cp "$here/../fonts/bricolage-grotesque.woff2" "$here/../fonts/bricolage-OFL.txt" "$out/fonts/"
py=${PYTHON:-/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13}
export VECLIB_MAXIMUM_THREADS=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
locked(){
 while true;do
   until /usr/sbin/sysctl -n vm.loadavg | awk '{exit !($2<8)}';do echo "Waiting for the Mac load to fall below eight";sleep 20;done
   rc=0
   python3 film/high-water/lock.py "$@" 2>&1 | tee "$out/work/last-command.log" || rc=$?
   if [ "$rc" -eq 0 ];then return;fi
   if [ "$rc" -eq 75 ] || grep -q '^Gameplay timings active' "$out/work/last-command.log";then sleep 20;continue;fi
   return "$rc"
 done
}
if [ "$#" -eq 0 ];then set -- proof wide tall encode playback;fi
for task in "$@";do
 case "$task" in
 proof) for aspect in wide tall;do locked node "$here/take.mjs" "$out" "$aspect" proof; done;;
 wide|tall) locked node "$here/take.mjs" "$out" "$task" take; "$py" "$here/finish.py" "$out" master-"$task";;
 encode) "$py" "$here/finish.py" "$out" web-wide-av1 web-tall-h264 web-tall-av1 web-wide-hevc web-tall-hevc web-wide-h264;;
 compact) "$py" "$here/finish.py" "$out" compact-wide-av1 compact-tall-h264 compact-wide-hevc compact-wide-h264 compact-tall-av1 compact-tall-hevc;;
 playback) locked node "$here/watch.mjs" "$out" web;;
 check-compact) locked node "$here/watch.mjs" "$out" compact;;
 masters) locked node "$here/watch.mjs" "$out" masters;;
 *) echo "Unknown task $task" >&2;exit 1;;
 esac
done
