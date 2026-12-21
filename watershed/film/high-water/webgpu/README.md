# High Water III · Water VII

Run from the Watershed directory. The film uses two current-rule replays. Alpine
20280403 uses crossing 115940 and raises home 2. Basin 7668520166 uses crossing
126078 and raises home 0. Both use the same 256² CPU solver as play. The camera
cut compresses elapsed time and runs through every intervening solver step.

The photographic lighting, 30 Hz wake and gate foam layers run on the film
entry point. They read the riverbed, current, depth, solved outflows, posts,
foundations and trunks. They never write back to the catchment. Play retains its
normal performance settings. The scene export and Blender motion adapter share
the field inputs. The WebGPU capture does not run Blender to render images.

Use Node 22.14 or later, npm ci, Chrome with hardware WebGPU, macOS, ffmpeg
with libsvtav1, libx264, libx265, libaom-av1 and libvmaf, ffprobe, and Python
3.11+ with NumPy. Set PYTHON to the interpreter or use the default bundled
Blender 5.2 Python. Allow at least 10 GiB of free disk.

- Run `npm run film:test` for the cut, water, outlets, obstacle and release tests.
- Run `npm run dev` and open `/film/high-water/?live&play` for a live preview.
- Choose an empty output directory outside the checkout, e.g. `out="$HOME/Movies/HighWaterIII"`.
- Run `npm run film -- "$out" proof` for isolated frames in each aspect.
- Run `npm run film -- "$out" wide tall` for resumable 90-frame chunks and master checks.
- Run `npm run film -- "$out" encode playback` for high-quality local versions and Chrome checks.
- Run `npm run film -- "$out" compact check-compact` for the bandwidth-limited versions.
  Compare the measurements in qa/ before choosing the site files. These commands never publish.

Each take draws at twice the output width and height with 4096² sun shadows.
Masters are silent BT.709 at 30 fps, 2560×1440 and 1080×1920. The 1,080 positions
include 20 blended positions across the two transitions. Chrome advances one exact
position at a time under the studio lock with a one-minute load limit of 8.
The recorder checks two site IDs, fixed solver steps, wake hashes, image variation,
the source digest and output cadence. Set EXPECT_BUILD to pin a whole-tree digest.
Reuse a directory only to resume the same revision. Use a fresh one for any change.

The published masters were recorded on the frozen film snapshot before integration
into main. Its source digest is
`a6d8996ac0e5bbf7bc8375188b499889f42e53ba3762f607bb16b01a317d5e91`.
The merged checkout includes newer game and tooling files and has a different
tree digest. Never bypass a replay mismatch by substituting a new seed.
