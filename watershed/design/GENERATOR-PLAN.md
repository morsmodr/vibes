# Watershed generator plan

Status: direction agreed with Jugal on 2026-12-20. The ownership split at the end is proposed and not yet approved. Nothing here is built. No issue is filed.

## Goal

Watershed's valleys stay procedurally generated, on purpose. Real places are not content.

The generator becomes a model: `generate(seed, levers)`, bounded by constraints. AI finds good seeds now. A loop improves the pipeline until any seed looks great. A seed can be frozen for a demo or a film.

## Decisions

1. **Yardstick:** real terrain statistics judge the shape. Jugal's votes judge the picture.
2. **First target:** Alpine, until its worst seeds are good. Basin follows.
3. **Optimization loop:** live renderer only, on a few fast signals.
4. **EEVEE and Cycles stay** as rendering outputs for cinematic videos. They are not judges in the fast loop.
5. **High-resolution geometry is a goal in its own right**, to feed EEVEE and Cycles. The fast loop must not starve it.
6. Real terrain is allowed only as a measuring reference.

## What was measured

All runs used the generator at `831140d` (`watershed/src/terrain.ts`), on the CPU.

### The generator against real terrain

Method: compute the same statistics on a generated bed and on a 256 x 256 window of real elevation.

- Generated bed: `generateTerrain(256, seed)` then `carveRivers(h, 256, seed)`, cell size 1.
- Real windows: AWS Terrain Tiles, zoom 13, about 15 m cells. URL `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`, height `(R*256 + G + B/256) - 32768`. No key. Attribution required.
- Registration check at Yosemite: Half Dome +4 m, El Capitan 0 m, Glacier Point +6 m, Yosemite Village +4 m against published heights.
- Statistics: relief ratio, height spread (hypsometric integral), share flatter than 3 degrees, share steeper than 30 and 45 degrees, median slope, channel share (drainage area of 60 cells or more), hollows share (priority-flood fill deeper than 0.2% of relief), river concavity (slope against drainage area, textbook 0.4 to 0.6).

| | relief ratio | height spread | flat % | steep 30 % | steep 45 % | median slope | channels % | hollows % | concavity |
|---|---|---|---|---|---|---|---|---|---|
| Yosemite Valley (37.7385, -119.588) | 0.33 | 0.29 | 24.78 | 43.47 | 23.38 | 25.41 | 7.95 | 0.00 | 0.49 |
| San Gabriel Mountains (34.305, -117.76) | 0.34 | 0.46 | 0.05 | 83.02 | 14.86 | 37.77 | 5.76 | 0.03 | 0.38 |
| Zion Canyon (37.27, -112.95) | 0.22 | 0.51 | 2.71 | 61.57 | 39.19 | 37.80 | 5.99 | 0.31 | 0.53 |
| Canyon de Chelly (36.13, -109.42) | 0.08 | 0.70 | 48.07 | 13.66 | 8.77 | 3.14 | 5.99 | 0.11 | 0.29 |
| Alpine, seeds 1 to 24, median | 0.22 | 0.31 | 4.19 | 36.78 | 15.56 | 23.03 | 7.94 | 4.38 | 0.21 |
| Basin, `landscapeSeed(1..24, "basin")`, median | 0.23 | 0.33 | 5.62 | 39.58 | 27.28 | 21.27 | 8.56 | 5.78 | 0.32 |

Findings:

- Alpine and Basin are one landform with two paint jobs. Relief is identical and the bands are narrow. Basin sits next to Alpine, not next to canyon country.
- River concavity swings widely by seed: 0.10 to 0.41 in Alpine, 0.18 to 0.51 in Basin.
- Generated land has 10 to 100 times more hollows than the real windows.

Limits: four real windows, 15 m cells, and no check yet against what Jugal finds beautiful.

### The generator at higher resolution

Method: `generateTerrain(n, seed)` for n = 256, 512, 1024, 2048, Alpine seeds 42 and 7. "New detail" is the RMS height a grid holds beyond a bilinear upsample of its own half-size grid, in world units (relief is 56). "Off the bed" compares every (n/256)th sample with the 256 grid.

| Samples across | Time | New detail | Cells over 1 unit off the 256 bed |
|---|---|---|---|
| 256 | 0.10 s | n/a | n/a |
| 512 | 0.28 s | 0.081 | 5.7% |
| 1024 | 1.10 s | 0.028 | 7.0% |
| 2048 | 4.37 s | 0.010 | 7.5% |

Seed 42 shown. Seed 7 is within a few percent.

Findings:

- It is cheap. Time grows with cell count, so 4096 should take about 17 s (extrapolated, not run).
- There is no fine content. Each doubling adds about a third of the previous detail. The noise stops at five octaves (`terrain.ts` lines 106 and 107).
- It is not the same bed. About 6 to 7% of cells move by more than a unit between sizes, so a film render at 2048 would not line up with the simulated water.

### How geometry reaches the renderers today

- Game: `src/reach/survey.ts` builds the mesh from the 256 bed plus `generateTerrain(1024, key)`. The first 65,536 points are the bed for rules and water. Finer points are visual only (`checks/integrated.md`).
- Blender: `film/scene/export.js` on the film branch sends the game's mesh as is. `blender.py` has no subdivision or displacement. A Cycles render cannot show more geometry than the browser.

## The model

Two kinds of lever, split by whether they can move the water's bed.

- **Shape levers** set the 256 bed the water runs on: relief, valley floor width, wall steepness, ridge spacing, erosion age, hollows kept, springs and channel size.
- **Detail levers** add everything finer than the bed: ledges, joints, talus, gullies, boulders. The film branch's world lab rules (`film/scene/world/`) already are these.
- **One rule joins them:** detail never moves the bed. Check it at every simulation point and at the waterline.
- **One world at three sizes:** 256 for the simulation, 1024 for the game, 4096 or finer for film.

This keeps the two loops independent. A detail change cannot alter which homes survive.

## Fast loop: shape, CPU only

1. Generate fresh seeds.
2. Gates: every river drains, the valley screen passes, no spikes or steps.
3. Known values: flat ground, cliffs, river concavity, hollows, scored against bands from real terrain.
4. Picture: pairwise votes on three fixed cameras in the live renderer.
5. Promote a lever change only if the worst tenth of fresh seeds improves and the pass rate holds.
6. Output the 12 worst and 12 best seeds each round.

It needs no GPU, so it does not compete with film renders.

## Slow loop: detail, judged in EEVEE and Cycles

- Gate: the bed is unchanged at every simulation point and at the waterline.
- Known value: detail kept per doubling, against today's one third. Real terrain keeps more than half (textbook range, not measured here).
- Picture: votes on a short list of close shots on frozen seeds, where detail is visible.

## Proposed ownership (not yet approved)

- **Film agent (issue 35, owns `film/scene/`):** detail levers, a film-size export to Blender, and the shot list. It stops changing the bed.
- **Terrain owner (Stream 2, owns `src/terrain.ts`):** lift the constants in `terrain.ts` into named levers, with a test that existing seeds come out byte-identical.
- **Unowned:** the yardstick tool and its real-terrain reference bands, as new files under `metrics/` (Stream 1).

## Next steps

1. Jugal approves or changes the ownership split.
2. File a `watershed:` issue for the yardstick and build it under `metrics/`.
3. Widen the real-terrain reference from four windows to a few dozen alpine valleys, and set the bands.
4. Brief the film agent and the terrain owner.
5. Record the decisions in `DESIGN.md`.

The two probe scripts used for the tables were throwaway and are not in the repo. The method sections above are enough to rebuild them as the yardstick tool.
