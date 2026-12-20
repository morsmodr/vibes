# Receiving valley prototype

This opt-in study is separate from the dry slope variants and from the
scored year. Run `npm run dev -- --host 127.0.0.1` and open
`/checks/look.html?landscape=basin&seed=42&mode=raised` or substitute
`alpine`. The controls replay the scenario with three boundary choices.

- Original uses the existing 256² solver with open ghost cells.
- Open sill extends the playable square with 16 one-unit cells on all
  sides. The outer boundary is sealed except for low terminal weirs.
- Raise & reopen uses the same 288² terrain, springs, weather and edits
  as Open sill. Only the height of the front outlet controls changes.

The causal comparison is the second and third runs. The original has a
different catchment area and no feedback. Terrain in the live viewer
follows the physical bed at full and subdivided vertices, including the
scripted brush edits. Both live versions use the same shallow-film
visibility rule. The status clock is in simulation seconds.

## Protocol

600 warm-up steps at 3× spring strength, then 400 calm, 480 storm, 640
drought, 600 further drought, 240 after a +2.5 fill and 320 after a −3.4
breach. Both edits have radius 4 at the deepest point on row 170 after
warm-up. DT is 0.05. Raise the front crest by 2.4 at 20 s, reopen at
76 s. Track a fixed gauge on row 253 at the strongest initial front outflow.
The local area counts cells with depth above 0.12 on rows 216–271 within
39 columns of that gauge. Local receiving storage includes rows 256–271.
Outflow is the previous second's total release over all front weirs.

The same pipe appears with opposite signs in the adjacent control
volumes. The test samples both signs at each face on every timed step.
The sealed perimeter permits no unaccounted edge losses. Low outer
sections spill at 1.55 times head to the power 1.5 per unit width,
limited by available water. This assumes free discharge below the lip.
Rain falls on the extended area too. The evaporation counter subtracts
unavailable demand in cells that would have gone dry. Balance includes
initial water, springs, rain, evaporation, both storage regions and all
outer releases. Raising the sill changes a boundary condition without
displacing stored water.

These are synthetic receiving valleys. The terminal stages and scale
are not calibrated against actual rivers. Rainfall, infiltration and
friction retain the game's simplifications. A back-edge channel can
really carry water. Visibility alone is insufficient evidence of a
physical blockage. The path check follows instantaneous positive face
flux from all springs and counts each reachable outlet once. It cannot
establish particle provenance. Transient ponding is allowed.

## Reproduce from watershed

```sh
npm run check
npm test
node --experimental-strip-types checks/receiving-water.mjs b42 a42 b3 a9 b5 a5 b777 a777 b913 a913 b20 a22 b1 a1 b14 a14
node --experimental-strip-types checks/reach-flux.mjs b42 a5 a42 a9 a777
```

The first regression also checks a closed basin and known spill elevation.
Set FRAMES to a fresh folder for raw depth frames and time series. Each
raw file contains a 288 × 56 Float32 bed, then one depth grid of that
size per row in the JSON time series. The bed in this window never changes.

For production-mode timing, build with
`node checks/reach-build.mjs /path/to/new-folder`, serve that directory
at a loopback URL and point PREVIEW to its root with a trailing slash.

```sh
PREVIEW=http://127.0.0.1:8000/ node --experimental-strip-types checks/reach-pace.mjs basin-gpu-raised alpine-gpu-raised
PREVIEW=http://127.0.0.1:8000/ SCALE=0.8 node --experimental-strip-types checks/reach-pace.mjs basin-gl-raised alpine-gl-raised
```

Use legacy or open instead of raised for controls. RAW writes worker
and frame samples to an existing folder. SNAPS enables screenshots for
a separate visual run. Each live run targets 240 steps per second. The
worker catches up in batches without dropping physical steps. Frame
samples and worker lag are distinct. Cold worker setup includes terrain
generation and warm-up. Scene startup includes the initial WebGPU fence.
Timing triples are median, p95 and p99. The optional 0.8 factor reduces
framebuffer dimensions only. Core solver buffers total approximately
1.77 MiB on 256² and 2.24 MiB on 288², excluding graphics and copies.

Do not use this as a drop-in replacement for the game worker. Upstream
depths, inundation, village safety and harvest can change. Adopting the
domain would require a simulation version in replays, coordinate mapping
for picks, homes and farms, and validation of full-year scoring. The game
continues to use its original open edge and grid.
