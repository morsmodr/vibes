# Weathered D and downstream flow

The ordinary game URL runs the UTC challenge. Use
`/?landscape=basin&seed=42` or substitute `alpine` for practice.
Both use the surveyed terrain and coupled river. Add `&cpu` to force
WebGL2. Old links containing `integrated` still work. Only the
`look.html` study keeps separate visual controls.

The record carries `physics: "weathered-reach-2"` and uses `replayReach`.
`replayReach` also accepts `weathered-reach-1` and regenerates the original
bed for those recordings. Use `replayYear` for untagged recordings. New daily results
prefix the storage key with the physics version so earlier scores stay
intact and never compete with different boundary conditions. Practice
still skips the daily store, including practice on a date seed.

## Shared surface

The survey starts from the seed's normal carved river, warmed water and
homes. It runs the same two edge splits, 1024² source, shape rules and
supported erosion cuts as look variant E (weathered D). Preserve the
original headwater samples for horizon placement. Protect occupied ground
and align all horizontal coordinates with the hydraulic grid.

Version 2 cuts a hollow into the best supported shoulder at each spring
before the survey. This can change downstream inundation. The wet mask
protects the hollow during meshing. It contributes no water to the solve.
The original spring rates and warm-up fill it and determine where it spills.

The first 65,536 elevations of this mesh drive the rules, flood solver
and initial fertility. The finer points are visual detail. They fade to
the plane of the three parent samples in the wet margin. The picking
index follows these triangles and the same moisture interpolation.
Fresh cuts clear fine relief within the updated patch. Sort extra
vertices by row before upload to bound subsequent brush work.

The outer 16 cells on every side use the coupled bed and dynamic depth.
High divides follow the hills into this strip instead of extruding
straight out. Terminal weirs release water above their crest. Scenery
beyond them has no additional storage. The shader thickens shallow
throughflow for visibility and subtracts exactly that increase from
the display bed. The original playable depth still feeds rules and homes.
The untouched game for the results screen uses the same initial bed,
home sites and hydraulic model. It starts after spring.

After warm-up, group open weirs by wet cross-section. Use their measured
heads to choose the main outflows. Outlets near the same level can share
a lake across low ground. The distant channel and surrounding terrain
follow a common cross-section, with local refinement at the banks. These
surfaces share boundary vertices with the water grid and read live depth
at the strongest active control among the initial outlets in each group.
A depth margin avoids switching on small ripples. They add no storage or
backwater beyond the weirs. A newly flooded bench gets a short extension
only. Floods do not recarve the distant landscape.

## Clock and checks

The worker targets 240 steps per wall second, including weather and
rule updates at their normal cadence. It schedules against the season
epoch, counts completed work and yields between bounded catch-up batches.
The accelerated solver advances two adjacent cells together in WebAssembly
SIMD. Each state write rounds to float32. Flux, limiting and evaporation
accounting use double precision in the original arithmetic order.
Unsupported devices fall back to the same sealed JavaScript solver.

The small Wasm module is checked in. Rebuild with
`sh src/reach/compile.sh` using Rust with the wasm32-unknown-unknown target.
Normal game builds require only the existing JavaScript toolchain.

From the watershed directory run the following checks.

```sh
npm run check
npm test
node --experimental-strip-types checks/river-ends.mjs
YEAR=1 REPLAY=1 node --experimental-strip-types checks/integrated.mjs b42 a42
node --experimental-strip-types checks/integrated.mjs a9 b3 a777 b777 a5 b5 a913 b913
npm run build
npm run preview -- --host 127.0.0.1
```

Use the actual preview URL in another shell. Run one browser test at
a time with no recording or other benchmarks active.

```sh
node --experimental-strip-types checks/game-pace.mjs http://127.0.0.1:4173/ gpu 3 daily
node --experimental-strip-types checks/game-pace.mjs http://127.0.0.1:4173/ gpu 3
node --experimental-strip-types checks/game-pace.mjs http://127.0.0.1:4173/ gl 1
```

The harness measures animation-frame intervals at a 1280 × 800 viewport.
Each distribution gives p50, p95, p99 and maximum in milliseconds.
The water age measures elapsed time from the season deadline of the
last received physics step to the main loop. It excludes monitor latency.
Compute age ends when the worker sends the buffer. The width histogram
records actual submitted pixel widths. The state array includes edits,
step, Wasm availability, untouched homes saved and first interactive time.
Arrival covers the live portion of the descent after input becomes available.
The integrated renderer disables multisampling and adjusts only 3D pixel
density, with a ceiling of 1,024,000 pixels. The HUD stays at page resolution.

## Integration trials on the M4

Use seed 42 and the default landing in both landscapes. These were
Chrome for Testing runs at different system loads. Treat them as
observations, not controlled estimates of each optimization's effect.

- The original Alpine clock reached 89.6 out of 100 weather seconds in
  21 wall seconds even at 59.95 fps. The first coupled JS prototype took
  20.9 s in Basin and 21.8 s in Alpine, with much larger mid-season lags.
- Isolated Alpine storm stepping took 1.04 ms in JS, 0.46 ms in scalar
  Wasm and 0.34 ms with paired lanes. The depth and balance matched after
  calm, storm and drought. The merged SIMD version replayed both 14,400
  step years exactly through the JavaScript fallback, including edits.
- Fixed 1100 × 688 spring renders with the paired kernel and no MSAA
  averaged 60 fps on WebGPU and WebGL2. Frame p95 ranged from 17.7 to
  17.9 ms. Water age p95 was 20.0 to 21.3 ms. System load was relatively
  low. Using the previous 1280 × 800 MSAA path on the scalar kernel
  averaged 53 fps in Basin and 57 fps in Alpine.
- Adaptive full-year tests before brush warm-up reached 59.4 to 60 fps
  by season in Basin and 58.5 to 60 in Alpine. All seasons completed.
  Concurrent CPU work was heavy. The worst water age reached 1.04 s
  on WebGPU and 2.29 s on a separate WebGL2 spring run. Rendering alone
  cannot establish that the game is on time.
- Keep the original roof coordinates. Re-selecting from the new water
  shifted the Basin camera by about 73 degrees. Keep the phase of
  the distant range tied to the first survey for the same reason.
- First use of the brush was expensive. Compile its degenerate line in
  the initial pass, update the display bed from each stroke, and avoid
  transferring a new full river frame while the solver is paused.

## Default game and first edit

Measure the first press separately from a held brush. The first update
of the Earth left percentage coincided with a long compositor stall on
Chrome on the M4. In a seed 42 Alpine trace, applying the first patch
took about 8 ms, followed by a 123 ms main-frame task. Skipping the
terrain patch, omitting shadow invalidation or simply fixing the label
width all left a pause above 100 ms. Holding the percentage constant
removed that pause. Keep the three digit columns rasterized and position
them by transform. The button exposes the exact value as its accessible
name. Check 100%, a two-digit value, <1% and zero.

House placement prepares local interpolation without moving the surveyed
bed. The brush refreshes the adjacent bank line, intersecting yards and
the affected sun and wind exposure. River snapshots can be coalesced
during catch-up. The untouched valley yields briefly to late live steps.
All season boundaries and runoff samples remain mandatory. Run the daily
browser check through autumn to verify the versioned first and best
records, legacy storage isolation and the untouched comparison.

Compare frame intervals with the age of the last received water step.
Other rendering jobs on a shared machine can push the solver behind
even when the display averages 60 fps. Keep the trial order, system
load and actual render widths with the measurements.

Keep adaptive scale fixed from the first valid dig or fill sample until
300 ms after the last one. Mid-drag resolution changes coincided with
occasional long stalls even after the counter fix. Check the submitted
width through a moving stroke and verify that scaling resumes afterward.
The HUD stays at page resolution throughout.
