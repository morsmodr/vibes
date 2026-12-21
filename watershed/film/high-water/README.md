# High Water III

See the [WebGPU recording guide](webgpu/README.md) for the released cut and Water VII. The following notes document earlier direction and EEVEE tests.

# High Water

A silent 36-second editorial review for Watershed. Open `index.html` directly for the interactive board. For live review run `npm run dev -- --host 127.0.0.1 --port 5278 --strictPort` from watershed and visit [the screening room](http://127.0.0.1:5278/film/high-water/?live). It starts paused. The remote control is the same in both modes. Use the arrow keys for a frame, Space to play, and the repeat menu to examine either dissolve, the gate or frame zero. The live page adds four camera trims, a simulation offset and transition width. The held images on the board illustrate selected moments. EEVEE studies switches renderer on a fixed camera.

## Direction

Use the time it takes to recognise a place. The eye finds two branches of water, then a red roof. A one-metre lift is almost comically small against the skyline. On our return to the steps it matters more than the mountain. Give the audience a moment to see that before pulling back. In the canyon, stay on the same piece of timber long enough for it to move. The first pulse of stored water precedes the shower.

The wide angle leads into an intimate composition twice, first a doorstep, then a crossing. The second visit to each subject pays off the first. Shot 03 is the quietest beat. Shorten this one first if the shadow crossing the dry hollow loses attention. In 07 keep the crop rows readable under the page gradient. In 08 leave room for the title below the dam. The bare foreground in the raw view will be covered by the landing copy.

The full track and vertical lens angles live in cut.js, with separate offsets for portrait. Both valleys continue through the overlaps at 17.50–18.30 and 34.75–35.65. These are deliberately asymmetric. The actual file join falls 0.35 seconds inside the returning Alpine shot. Clock, view, light and camera velocity continue across it. The last sampled frame is 1079.

## Replay evidence

- Alpine 20280403 uses crossing 115940 and foundation [2]. The identical plan with no foundation lost that home at year second 178.33. The paired outcomes were five versus four homes. The live weather jumps forward at the cut at 7.5 seconds, reaches a storm at 10.3 and returns to the same cottage.
- Basin 7668520166 uses crossing 126078 and foundation [0]. The lower crossing earned 1546.09 grain compared with 915.89 at the other site. Both ended with four homes. The gate opens automatically at year second 200. The comparison supports a crossing choice. It does not isolate an effect of the release on crops.
- The calendar contains 23 Alpine surveys and one Basin survey. Four Alpine candidates received visual comparisons. Retain 20280403 for cottage recognition. A regional shortcut that resolves to the same canyon is not another seed.
- The worker uses the fixed farms from prepare, then submits a single validated start plan. Historical earthmoving footage and player planting are excluded. No active route uses the spring worker.
- The preview samples the actual year at 10 Hz in edit time and interpolates the packed fields for display. Time skips still run all solver steps. The gate starts at step 9600, without blending the raised sill across the opening. The solver removes the sill while the visible stoplogs withdraw over 108 steps. A paused seek reconstructs the plan and camera. The preview is not a promise of real-time rendering speed.
- The initial 512 × 288 wide diagnostic covered all 1080 positions. Eight discontinuities coincide with the eight intended cuts. The wrap had mean absolute RGB difference 1.17 against a 1.55 median. Shots 03, 07 and 08 have since been reframed. Portrait has still checks only. Both final paths need fresh continuous review after motion approval.

## Lightweight checks

From watershed, run the following without a GPU. HIGH_WATER points to the local evidence directory. The layout and board checks use Chrome with the GPU disabled.

```sh
node --experimental-strip-types --no-warnings film/high-water/proof.mjs
node --experimental-strip-types --no-warnings film/high-water/gate-check.mjs
node film/high-water/delivery.mjs
python3 film/high-water/budget.py "$HIGH_WATER"
node film/high-water/board-check.mjs "$HIGH_WATER"
node film/high-water/site-proof.mjs "$HIGH_WATER" title-tall phone
```

The gate check steps the real solver and inspects the Three.js mesh without drawing it. At steps 9599, 9612 and 9707 the centre tailwater depth was 0, 0.54 and 0.80. The gate moves by translation and clipping at the abutment. The same test projects the entire gate at every relevant frame through five cover crops, well clear of the page heading. The landing check serves the unmodified HTML, CSS and JS locally, substituting only the selected still. It checks reduced motion, navigation and zero video requests. The site's actual media are unchanged.

## Still handoff

The production candidate is the single Raking profile at graphics revision 9ad823b, with light.py carrying the game's per-house panes. Static game and EEVEE comparisons are made only after verifying the plan, step and replay receipt. Use the lit portrait derived from the equivalent window pose. Its house transforms, pane arrays and weather match across aspects. No geometry or state is transplanted from another year. The original crossing studies predate the revised framing.

Use lock.py around any GPU use and coordinate the time window. still.sh handles one named study in an empty directory. layout-still.py uses disposable import storage for a single angle and retains the proof, checksummed images and manifest. Do not loop the still importer to produce a film. The older benchmark and watch scripts are for subsequent authorized tests only.

## Production decision

The earlier Reach benchmark had three camera changes per tier on each of two already loaded scenes, with four samples, ray tracing and a PIZ half-float write. Median seconds per image were 0.924 and 1.074 wide, 1.011 and 0.720 tall. The resulting 33.6 minute estimate excludes overlap, surface updates, compositing and encoding. The graphics handoff measured a median 9.77 seconds per fresh 32-sample Raking still at 720p across eight tests. Neither measurement establishes animation throughput or quality.

There are 2160 output images and 100 additional dissolve layers. With ten minutes for setup and twenty for encoding, assumed render multipliers of 1×, 2× and 4× over the previous cached test and assumed per-layer updates of 0.5, 1 and 1.5 seconds give about 84, 138 and 227 minutes before QA. These are scenario calculations. A two-hour render and encode window allows 2.39 seconds per layer after those allowances. Reserve additional time for QA. Reject the fast setting if it flickers.

For the next approved motion test, measure persistent Blender updates on a wet foundation, withdrawal and skyline. Start with shutter blur off. Compare samples for motion stability and reflected detail. Check for tree aliasing, wet-edge chatter, disappearing structures, sleeve clipping, crop stress, fast shadow changes and popping during the two dissolves. Measure peak memory and time through compositing and a verified write. Test both aspects separately.

The still packer assigns texture density by projected triangle size. Freeze an atlas per shot covering both end poses and the midpoint. Reuse geometry and materials where topology agrees. Refresh the water positions, active wet faces, signed current, optical maps, wet ground, gate mesh, pane states, crops, cloud shadow and camera-dependent atmosphere at the exact solver sample. The still export omits live rain particles. Validate a moving rain treatment before signing off. A stale water mesh, camera-only render or repeated sky would fail this test. A persistent animated EEVEE renderer and measured motion quality are still pending.

## Storage and delivery

Full EXR storage would require about 20.8 GiB before overlaps. Budget one aspect at a time with eight-frame chunks, two layers at a dissolve, 50 percent headroom over the largest measured EXR, 896 MiB for caches, 1024 MiB for an active compressed master, 192 MiB for deliverables and posters, and 192 MiB for working copies. Keep 3 GiB free. Recheck available space and outstanding allocations before each write. Pause on any overrun. The dry rehearsal verifies a low-space stop, atomic checkpoint replacement, hash matching and rejection of a changed edit or a torn checkpoint. It writes no video.

After approval, validate each chunk by decoding it and checking frame count, timestamps and checksums before releasing only its own scratch. Bind resumable chunks to the exact edit, year plan, renderer, settings, aspect and frame interval. Preserve the active master until its derivatives pass. If a second master cannot fit, move the validated first to separately provisioned storage or pause. Keep other teams' files intact.

delivery.mjs checks the actual markup, local codecs and filters. Wide requires AV1 and HEVC at 2560 × 1440 plus H.264 at 1600 × 900. Portrait uses H.264 at 720 × 1280 from a 1080 × 1920 render. Use matched first-frame AVIF and JPEG posters. Check 1080 distinct presentation timestamps spaced 1/30 second apart, the decoded wrap, both dissolves, poster handoff, cover crops, reduced motion and playback on the real site. The old finish script assumes 360–600 frames and a different master size. It cannot be reused as-is.
