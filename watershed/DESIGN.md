# Design notes

## Spike: water simulation in a Web Worker (2026-12-19)

Question: can TypeScript in a Web Worker run the water simulation fast enough, or do we need Rust/WASM?

Answer: TypeScript is enough. Keep it.

### Setup

- Shallow-water "virtual pipes" model on an n×n grid (`src/sim.ts`), 0.05 sim seconds per step, 240 steps per real second.
- Runs in a Web Worker (`src/sim.worker.ts`). Each frame it sends one float per cell (water depth) to the main thread, which uploads it as a texture. The water surface is displaced on the GPU.
- Timing is measured inside the worker over batches of steps, since worker timers are coarsened to about 0.1 ms.

### Results

MacBook Air M4, headless Chrome 143 on Metal (real GPU), seed 42, rain on, 15 s per run with the first third dropped as warm-up. Median of the worker's 500 ms windows.

| Grid | ms per step | Steps/s achieved (target 240) | Render fps |
| --- | --- | --- | --- |
| 256×256, first version | 1.16 | 240 | 60 |
| 512×512, first version | 3.95 | 193 (worker saturated) | 60 |
| 256×256, ghost-ring version | 1.11 | 240 | 60 |
| 512×512, ghost-ring version | 2.21 | 240 | 60 |

The same two versions in Node 22, best of 3 × 200 steps after 300 warm-up steps:

| Grid | First version | Ghost-ring version |
| --- | --- | --- |
| 256×256 | 0.80 ms | 0.69 ms |
| 512×512 | 3.96 ms | 2.75 ms |

Both versions end with identical water volume, so the speedup changes nothing about the physics.

The browser's 256×256 figure is higher than Node's and barely moved with the optimization. A likely cause is macOS scheduling the lightly loaded worker on an efficiency core. That is a guess, not measured.

### Decisions

- **TypeScript plus Web Workers, no Rust/WASM.** At 256×256 the simulation uses about a quarter of one core. At 512×512 it holds 240 steps/s with room to spare.
- **Ghost ring around the grid** instead of edge checks in the inner loop: 31% faster at 512×512 in Node.
- **Water drawn on the GPU** from a depth texture, so the main thread does one 256 KB copy per frame.
- **Map size stays at 256×256 for now.** 512×512 is affordable if we want bigger maps later.

### Headroom if we need it later

- Split the grid into bands across several workers with SharedArrayBuffer. This needs cross-origin isolation headers, which GitHub Pages cannot set.
- Move the simulation into WebGPU compute shaders.

## Proof of concept: a playable run (2026-12-19)

Question: is steering water to keep farms alive through a year of weather a game?

### What's in it

- **Brush:** Raise and Lower edit the terrain inside the worker (`WaterSim.brush`). The worker sends back only the changed rectangle; the renderer uploads only the changed rows. Flat shading means no normals to recompute.
- **Weather** (`src/weather.ts`): a seeded 5-minute year of three seasons, made of calm, rain, storm and drought phases. It opens with 30 s of calm to place farms, and autumn always brings a storm. The forecast bar shows the whole year.
- **Farms** (`src/farms.ts`): up to 5, placed on flattened ground. Rain waters every field. In calm and drought a field needs visible water within 10 cells or it withers, faster in drought. A flooded field drowns in about 12 s. Harvest grows while a farm is damp.
- **Rivers:** world generation routes drainage by priority-flood from the front edge, carves a shallow bed from each of 3 springs along it and fills the lakes on the way, so rivers run from the first frame. This fixes the spike's thin rivers.
- The worker uses the simulation only through `WaterSim`'s fields and methods, so another model (for example WebGPU) can replace it without touching the renderer.

### Checks

- Headless Chrome on Metal, seed 5, one full scripted run: 60 fps throughout, including while brushing and during a storm; sim 0.9 to 1.1 ms per step; world generation plus a 600-step warm-up takes about 0.26 s. The run ended with the end card, and Play again kept the seed.
- Balance was tuned with full 5-minute runs in Node with farms at set distances from water (seeds 42, 777, 5). Untended, farms far from water die in the first drought and farms by the river drown in long storms, so the player has to act. Whether that is fun needs a human playtest.

### Dropped

- Straight trenches from a downhill walk biased toward the front: looked artificial. Replaced by priority-flood drainage.
- Rain film depth as soil moisture: rain leaves under 0.02 depth on the plains, too little to measure. Rain now waters fields directly.

### Open

- River banks show stair steps where the bed cuts through a saddle.
- No touch controls yet: tools need a mouse.

## Metrics (2026-12-19)

`npm run metrics` measures six numbers, checks each against a target, compares it with the last run and appends the result to `metrics/history.jsonl` with the commit, machine and load average. `--quick` runs the four that take seconds.

| Group | Metric | Target | Why |
| --- | --- | --- | --- |
| Performance | Sim step at 256² in Node, best of 5 | ≤ 1 ms | 240 steps/s within a quarter of one core |
| Performance | Frame interval p95 while brushing, production build in headless Chrome | ≤ 18 ms | Smooth 60 fps while playing |
| Accuracy | Water created or lost in a closed basin over 20 sim minutes | within ±0.1% | Water should never appear or vanish |
| Accuracy | Dam-break front speed relative to Ritter’s solution | 0.50–1.05× | Catch slower floods or overshoot before tuning erosion |
| Accuracy | Same seed and inputs give bit-identical water | yes | Replays, shared seeds and forecast training need it |
| Experience | Untended farms alive at year end, 8 seeds | 20–60% | Neither safe nor hopeless without the player, so choices matter |

Baseline, all on target: 0.78 ms, 17.3 ms, 0.000001%, 0.559×, yes, 52.5%.

- Timing depends on machine load. The run records the load average and warns above half the core count; compare timing only between quiet runs. Headless Chrome caps at 60 fps and doesn't wait on the GPU, so the frame metric measures main-thread cost. The GPU spike needs its own GPU timing.
- For the dam break, the left half of a flat 256×256 map starts one unit deep and the right half dry, with evaporation off. After 8 sim seconds, the last cell at least 0.01 deep on the centre row is 28 cells downstream. That gives 3.5 cells/s, or 0.559× [Ritter’s ideal dry-bed front speed](https://tilupy.readthedocs.io/en/latest/auto_examples/Analytic_Solutions_Front/index.html) of `2√(g h)` with `g = 9.81` and `h = 1`. The depth cutoff ignores numerical traces. The same test at 512×512 gives the same distance.
- The lower limit allows about 10% slowdown from this baseline. The upper limit allows 5% above the ideal speed. Passing still leaves a large gap to 1×. Per-step damping may contribute to that gap.
- To keep the suite small, we left out three other checks we tried, covering still-water ripple (already 5e-7), rivers reaching the front edge (100% of 8 seeds) and weather variety (100% of 500 years have a storm and a drought).
- Next: a tuning loop that searches simulation and balance parameters against these targets.

## Spike: GPU water with WebGPU compute (2026-12-19)

Question: can the water simulation run on the GPU through three.js TSL compute at 1024² and 240 steps per second on the Air, matching the CPU version?

Answer: yes, with a wide margin. Go.

### Setup

- `src/gpu/water.ts` ports `src/sim.ts` pass for pass: a flux pass and a depth pass per step, with water in GPU storage buffers. The renderer draws terrain and water straight from those buffers (`positionNode` reads them by vertex index), so nothing is copied per frame.
- `gpu.html` (`src/gpu/bench.ts`) runs the checks. Headless Chrome 143 on Metal, MacBook Air M4, seed 42, rain on. Speed is the best of 3 batches of 600 steps after 300 warm-up steps, timed by GPU timestamp queries and by wall clock up to a GPU sync. The whole benchmark ran 3 times with matching results.

### Results

| Grid | GPU ms per step | Max steps/s (wall) | Share of GPU at 240 steps/s | CPU worker, for comparison |
| --- | --- | --- | --- | --- |
| 256² | 0.016 | about 54,000 | under 1% | 0.7 to 1.1 ms per step |
| 512² | 0.093 | about 10,500 | 2% | 2.2 to 2.8 ms |
| 1024² | 0.68 to 0.71 | about 1,450 | 17% | not feasible |

- **Matches the CPU:** after 1200 steps at 256² from the same start, total water differs by 0.00001% and the largest single-cell depth difference is 0.0004. Expected from floating-point rounding, not a logic difference.
- **Reading water back to the CPU** (farms need it): 1.0 to 1.1 ms for the whole 1024² map, 0.2 to 0.3 ms for a 16-row band. Farms can sample a few times a second at no real cost.
- **A full frame at 1024²** (4 steps plus rendering, waiting for the GPU to finish): p50 about 9 ms, p95 about 10 ms, against a 16.7 ms budget at 60 fps.

### Caveats

- Headless Chrome at 1280×800 and pixel ratio 1. A real window at pixel ratio 2 renders 4× the pixels, so render cost will rise; the simulation's share won't.
- Runs were short (seconds), so the fanless Air's sustained throttling isn't measured. Check during a full 5-minute run once the game uses it.
- Other GPU work changes the numbers. With the test page also open in a visible Chrome tab, 1024² measured 1.2 ms per step and 14 ms per frame; with less going on, 0.68 to 0.79 ms and 9 to 12 ms. Compare GPU numbers only between quiet runs.
- Chrome only. Safari and Firefox are untested, and the research notes higher dispatch overhead in Firefox (about 1 ms per kernel, which at 2 passes per step would cap it near 500 steps/s).
- rAF timing in headless Chrome doesn't wait on the GPU (uncapped frames reported 0.1 ms), so frame cost has to be measured with an explicit GPU sync, as here.

### Decision

- Jan 3 demo map: 512×512 on the GPU, 256×256 on the CPU worker where WebGPU is missing (Jugal, 2026-12-19, issue #6). 1024² waits for a full 5-minute run at pixel ratio 2 that holds 60 fps.

### Next

- Done (issue #9): the game runs on `WebGPURenderer`. With WebGPU, the water runs on the GPU at 512² and the rules (`game.ts`) on the main thread, which reads the depth back ten times a second for farms. Without it, or with `?cpu`, the worker runs everything at 256² and the same renderer draws it through WebGL2. The water material is TSL now.
- The map is 256 world units across at any grid size. Fluxes are scaled by cell area so waves keep their world speed, and farm, brush and river radii are in world units. At 256² every result is unchanged.
- Measured headless (M4 Air, Chrome with Metal): both paths hold 60 fps and 240 steps/s; a full 5-minute run on the GPU held 60 fps through a storm. The frame-time metric now runs on the GPU path and still gives 17.3 ms p95.
- The same seed plays differently at 512² and 256² (more lakes and river water at 512²; Codex found 25% of farm sites differ in moisture on seed 42, issue #10). Daily Valley's scored runs should use one grid for everyone, 256² on the CPU, with 512² for sandbox play.
- 1024² leaves room for erosion (about 3× the work per step, per the research) inside the budget.

## Brief, three streams and the view split (2026-12-19)

- **Direction now lives in `BRIEF.md`:** the daily challenge, the rules we hold to, the look, the interface, what done means, and which of three streams owns each file. The target look is `design/target-frame.html`.
- **Dropped from the README:** the pillars, mechanics and plan of the earlier sandbox idea. They contradicted the daily challenge (for example "no two runs share a map").
- **`src/main.ts` no longer draws.** The renderer, camera, light and sky moved to `src/view/stage.ts`, the ground to `src/view/land.ts` and the water surface to `src/view/water.ts`, so the view can change without touching the game wiring. `src/contract.ts` holds the types the rules and the interface share.
- **Check that nothing changed:** the same scripted shots (at 3 s, after two farms and a 1.5 s dam, and in rain at 40 s) on seed 42, on the GPU and CPU paths, in headless Chrome on Metal at 1280×800. Mean pixel difference between this build and the one before is 0.008 to 0.059 out of 255. Two runs of the build before differ from each other by 0.004 to 0.153, because the game is paced by the wall clock.

## Stream notes

Each stream writes only under its own heading (see "Three streams" in `BRIEF.md`).

### Stream 1: rules

- **The year** (`src/year.ts`): `createYear`, `act` and `advanceYear` from `src/contract.ts`. Three seasons, each planned with the water still, then played. The year's clock is the weather's run seconds from `forecast(seed)` (100 per season), so the forecast and the year curve keep their units. The rules update every 4 steps (`RULE_STEPS`) whatever batch the caller passes, so a worker that runs 16 steps one frame and 3 the next gets the same year as one that runs 1013 at a time (tested).
- **A season is 4,800 steps** (`SEASON_STEPS` in `src/tuning.ts`, where every tuned number of the year lives): 20 s at the worker's 240 steps per second. Measured in Node on the M4 Air, load average about 9, one process: a whole season with the rules costs 2.8 to 3.6 s of CPU (0.6 to 0.75 ms per step) on seeds 42 and 20261220, so the worker is busy about 15 to 18% of the time. The browser's worker measured 0.9 to 1.1 ms per step earlier, about 25%.
- **The weather's rates stay as they are.** I compared the ground under visible water (depth ≥ 0.35) at the end of every weather phase on seeds 42, 777 and 5. Scaling rain by 5 (to bring the same depth of rain per phase as the 24,000-step season) flooded 40,000 of 65,536 cells in every storm, a sheet of water over the whole valley, against 16,000 to 22,000 in the old five-minute run. Scaling by 2 or 3 gave 24,000 to 34,000. Unscaled gave 15,000 to 18,500 in storms and 7,000 to 10,000 in rain, close to the old run's 16,000 to 22,000 and 7,700 to 11,000, because the depth of the rain film follows the rate of rain, not its total.
- **Earth budget** (`src/earthworks.ts`, issue 12): one allowance a year, `EARTH_LIMIT` = 3,000, priced as the sum of every cell's height change at 256². Digging and filling both cost, undoing a stroke costs again, and many small strokes cost what one big one does (tested). `act` measures the ground that actually moved, after clamping, and puts it back if the budget can't pay. Measured on seeds 42, 777, 5 and 20261220: levelling a field costs 118 to 354, and one second of brushing at the interface's rate (14 height units per second, radius 6) costs 528. So 3,000 buys five fields and about three seconds of brushing. This is a first guess to tune with the bot scorecard.
- **Five homes** (`src/houses.ts`, issue 13). The seed places them after warm-up on dry (no water above 0.05 within 2 cells), level (under 1.5 of relief within 2 cells) ground 4 to 18 cells from visible water and 0.3 to 3 above its surface. Candidates sorted by height above the water are split into five bands and the seed picks one home from each, at least 24 cells apart, so every valley has homes from very exposed to fairly safe. Fallbacks, in order: any band, half the spacing, any dry cell. A home is lost after 3 run seconds of water at least 0.3 deep on its 3×3 cells; dry time drains that away at the same rate, so a splash is survivable. Fields keep 12 cells from a home so levelling one never moves a home's ground.
- **Loss sentences** name the home or field by its setting when the year starts or the field is planted ("riverside" within 7 cells of water, else "hillside" 1.8 or more above it, else "lowland"), told apart from far to near ("far lowland") or by order of planting ("second riverside"). The cause is the weather the player saw coming ("in the second spring rain"), or in calm and drought the player's own earthworks within 24 cells ("after the ground beside it was dug"), or "when the river rose".
- **Untended homes**, nobody acting, seeds 1, 2, 3, 5, 8, 42, 777 and 20261220: 18 of 40 lost (1 to 3 per seed) on the terrain with rounded banks (cd6f5a6), 13 of 40 (0 to 3) before it. A player can save homes, and some valleys threaten more than others.
- **Fertile floodplains count.** `createYear` keeps `fertilityMap` from `src/fertility.ts` (1 to 1.5, highest on the low banks of the water after warm-up) as `year.fertility`, and a field harvests its centre cell's multiplier for the whole year. Levelling ground does not move it. It must show on the land (rule 2): the view can draw `year.fertility`.
- **The result.** When autumn ends, `year.game.result` holds homes saved, harvest, earth moved and one symbol a season (🟢 nothing lost, 🟡 a field lost, 🔴 a home lost). `Challenge` has `year` (1 on 2026-12-20 UTC), and `challengeOfSeed` tells a daily seed (YYYYMMDD from Year 1 on) from a practice one. The share text starts "Watershed, Year N", or "Watershed, practice valley 42", and says nothing about where things are or what the weather was.
- **Replay.** `year.record` is the seed and every accepted action with the water step it happened at. It is plain JSON. `replayYear(record)` plays it again and gets the identical year, bit for bit, whatever batch sizes either run used (tested on seed 20261220 with 3 seasons of random edits). It throws rather than diverge if an action doesn't fit.
- **Bot scorecard** (`metrics/bots.ts`, run by `npm run metrics`). Six fixed strategies each plan once before spring, then let the year play, on seeds 1, 2, 3, 5, 42, 777 and 20261220. A strategy wins a seed when nothing scores better by `compareScores` (ties all win). The metric is the share of seeds the best strategy wins, and it fails at 100%. Result on this build (after stream 2's rounded banks, cd6f5a6): 71% (5 of 7), on target. Each cell is homes saved, harvest, earth moved; * wins.

  | Seed | Do nothing | Fields by the river | Fields in between | Fields high and dry | River fields, levees uphill of homes | Fields in between, drains from homes |
  | --- | --- | --- | --- | --- | --- | --- |
  | 1 | 2, 0, 0 | 2, 905, 447 | 3, 1102, 685 | 2, 1146, 1047 | 5, 845, 2709 * | 3, 1105, 1063 |
  | 2 | 3, 0, 0 | 3, 1618, 1036 * | 3, 923, 911 | 3, 949, 1073 | 3, 1617, 2997 | 3, 924, 1251 |
  | 3 | 3, 0, 0 | 3, 1282, 706 | 3, 1156, 748 | 3, 1025, 1060 | 5, 972, 2969 * | 3, 1225, 1593 |
  | 5 | 3, 0, 0 | 3, 1184, 737 | 3, 1141, 488 | 3, 827, 429 | 4, 1072, 2999 * | 3, 1144, 1442 |
  | 42 | 2, 0, 0 | 2, 1446, 349 | 2, 655, 750 | 2, 110, 550 | 3, 1445, 2611 * | 2, 678, 1338 |
  | 777 | 4, 0, 0 | 4, 816, 653 | 4, 1157, 988 * | 4, 529, 643 | 4, 816, 2915 | 4, 1156, 1579 |
  | 20261220 | 3, 0, 0 | 3, 901, 402 | 3, 720, 609 | 3, 432, 354 | 4, 899, 2664 * | 3, 899, 1485 |

  - **The terrain moves these numbers.** The same bots on the terrain before cd6f5a6 gave 57% (4 of 7): uphill levees saved a home on only 2 seeds, and doing nothing kept 2 to 5 homes instead of 2 to 4. Retune after each terrain change by rerunning `npm run metrics`.
  - **Dropped: earth under a home.** The first scorecard had a bot that piled earth under each home. It saved all five homes on 6 of 7 seeds for about 600 earth, so homes (which outrank harvest) made it the answer to every valley. Homes are buildings, so earth can now be moved beside a home but not under it ("Too close to a home").
  - **Homes flood from upslope.** Watching seed 42, the homes lost in the autumn storm were 12 to 16 cells from the river and the water reached them from higher ground behind, as storm runoff, not from the river rising. A full ring of earth round each home trapped the rain and lost 2 to 5 homes a seed; a levee facing the river dammed the home's drainage and lost up to 3 more than doing nothing; drains dug downhill changed nothing. A levee on the uphill side, open below, saves homes (on 5 of 7 seeds on the current terrain). So homes reward reading the land, which is the skill we want, and the loss sentence ("in the autumn storm") points at the weather that brought the runoff.
  - The earth limit binds only for the levee bot (2,611 to 2,999 of 3,000). Five fields cost 349 to 1,073. No field placement wins everywhere: by the river harvests most on 4 of 7 seeds, in between on 3, high and dry least on 5.
  - Untended farms (the old five-minute metric) went from 52.5% to 55% on the terrain before cd6f5a6. That moved with stream 2's terrain, not with these rules: the five-minute game path is unchanged.
  - The scorecard and untended runs together made `npm run metrics` take 5 min 40 s at a load average of 8 to 13.
- **The metrics play the year** (2026-12-20). The determinism check and the untended run now use `createYear`, `act` and `advanceYear`, and the old five-minute game code (`advance`, `brushAt`, `placeFarm` in `src/game.ts`) is gone. Untended fields (five at 4 to 22 cells from water, nobody acting, 8 seeds) survived 70% of the year, above the 20 to 60% target. In the year a drought dries a fifth of the water it did in the five-minute run, so fields stay damp longer. Withering at 0.02, 0.025 and 0.03 per second gave 57.5%, 47.5% and 47.5%. `FIELD.WITHER` is now 0.025, and the field numbers moved into `src/tuning.ts`.
- **The scorecard covers the basin.** Three sandstone basin practice keys (`landscapeSeed(42, 777 and 5, "basin")`) joined the seven alpine seeds. With the new withering the best strategy (river fields with uphill levees) wins 7 of 10, on target. In the basin, nobody acting loses 2 to 4 homes of 5 (9 of 15) against 1 to 3 (18 of 40) in the alpine valley, so the basin is the harder practice valley. I left that as it is: daily valleys are all alpine, and one set of home rules for both keeps them comparable.
- **Flood speed: no change** (issue 16). Damping is not the cause: off, 0.995 and 0.999 all give 0.559, and halving the step gives 0.539 to 0.559. At the metric's 0.01 cutoff, Ritter's own profile puts the front at 0.85, so 0.559 is 66% of what the metric can show. A staggered shallow-water scheme with momentum advection reached 0.639 and conserved water, but cost about 3× the step, so the pipe model stays for now.
- Timing in these runs is unreliable: load averages of 23 and 39 at the start, with the sim step at 2.2 to 2.6 ms against 0.73 to 0.78 ms on a quiet machine. `src/sim.ts` is unchanged.
- **Playtest** (`node --experimental-strip-types metrics/playtest.ts [--all | --seed N|today] [--phone]`). Builds the game, serves it on 5191, and plays whole years in headless Chrome with the real tools: plants fields by clicking or tapping, presses Start, and saves screenshots (arrival, each plan, the wettest moment of each season, the result) and a play-by-play with every refusal and loss. It fails if the browser's year differs from `replayYear` in Node, the year moves while planning, a season takes outside 17 to 25 s, the tools stay usable 1 s into a season, a loss has no sentence, or the console logs an error. On 2026-12-20, `--all` (today's valley, 42, 777 and 5, at 1280×800 and on a 390×844 phone) played 8 of 8 years with the Node replay matching exactly. Until the interface exposes `window.watershed.record` (asked in #17) it rebuilds the record from the fields it planted, so by default it doesn't dig or fill. `--brush` adds a dig and a fill stroke before autumn, with the mouse or with real touch events, and passes on 42 at both sizes; it skips the Node replay until the hook lands, since stroke sizes follow frame timing.
- **Spring is gentler, so every season matters** (2026-12-20). Untended across 20 valleys, 25 of 34 home losses came in spring: the first storm took every exposed home and later storms of the same size found only safe ones, so summer and autumn barely mattered. `SEASON_RAIN` in `src/weather.ts` scales rain by season, through `rainAt`. Tried, as home losses in spring, summer and autumn of 100: [1, 1, 1] gave 25, 3, 6; [0.5, 0.8, 1.3] gave 8, 4, 37; [0.4, 0.7, 1.5] gave 3, 7, 45; [0.65, 1, 1.1] gave 13, 5, 21; [0.6, 1, 1] gave 12, 5, 17, the same 34 in all as today. Kept [0.6, 1, 1]: spring shows where water goes, autumn decides. Summer stays quiet for homes because it is the drought season, the fields' danger.
- **Fill builds banks, not spires.** Holding Fill in one place piled earth up to 67 high. Fill now can't raise ground more than `BANK_HEIGHT` (4) above where it began the year. The levee bot raised up to 4.6 to 5 before. With the cap it saves the same homes on all 10 seeds and moves 2 to 3% less earth.
- **`quote(year, action)`** gives the earth an action would cost, with the same refusals as `act`, without doing it, so suggested banks and drains can show a price.
- **The year is measured against the valley left alone.** On the scorecard, planting fields never changes which homes flood, so a careless year and an empty one both end with the same homes, and the result can't tell you what your work did. `leftAlone(seed)` in `src/year.ts` plays the same valley with nobody acting (about 11 s in Node) and returns its homes saved and its home losses, matched to the player's homes by cell. `Result.leftAlone` is optional, filled in once the worker that computes it answers. Share text then reads "🏡 4/5 homes (2 more than left alone)" through `homesVsLeftAlone`. On the scorecard, uphill levees beat the valley left alone by 1 to 3 homes on 7 of 10 seeds, match it on 2 and lose one on 1, so the comparison can come out either way.

### Stream 2: view

- **Postcards.** Run `node --experimental-strip-types metrics/postcards.ts [directory]` from here. It reuses port 5192 or starts and closes its own Vite server. `look.html?seed=42&rain=1` shows the initial water without running the rules. Add `&still` to freeze the view clock. Default output goes to the system temp directory.
- **Timing method.** Headless Chrome on Metal, M4 Air. Daily address at 1280×800 and a 390×844 phone viewport at 2× pixel ratio. View timings below are best mean milliseconds per frame of three 55-frame windows after 150 frames uncapped, gating animation requests on WebGPU queue completion. They include browser and game work. Ungated rAF ran ahead of the GPU, so I discarded it. Baseline before and after adding the separate viewer (same game code) was 1.41 / 1.47 ms under heavy load. Capped spot checks showed 60 fps on daily, GPU practice and WebGL2. A phone viewport does not measure phone hardware.

- **Erosion.** Rain paths pick up loose soil on slopes and drop it on fans. Bands of harder rock leave benches. A reverse priority flood integrates catchment area for deeper tributaries and selects a camera focus in the middle reach. I dropped a local curvature heuristic that pointed at empty grass on 777. Limiting lowland incision brought untended survival from 62.5% to 55%. Daily worldMs was 429–532 ms, practice 42 reported 380 ms (GPU submission only). Daily view 1.19 / 1.16 ms under load. The first brush check after tuning was 18.5 ms on a busy machine.

- Erosion passed all six metrics after rebase (17.8 ms brushing). Commit 89004ab switched all live valleys to CPU simulation. Subsequent comparisons cover both drawing backends on that grid.
- **Horizon.** Join widening rings to the boundary vertices and blend the adjacent relief into receding ridges. Only the original square simulates. A flat extension exposed the seam on 777. Dry cuts could also win the initial focus on 42, so snap to a nearby wet channel once on first depth. The locked pivot and camera clearance keep the view on the valley. 1.32 / 1.26 ms, 60 fps capped on daily, practice and WebGL2.

- **Slopes.** Use centred differences on the grid and blend scree, turf and meadow by grade and height. Read wetness from the worker depth without another message. Dropped full-range normal updates while brushing. Best desktop / emulated phone 1.49 / 1.31 ms, capped 60 fps.

- **Air.** A single wrapping noise texture drifts over the sky, shafts, slopes and foreground wisps. Evaluate haze along the view ray instead of marching a volume. The first shafts cut off sharply at the skyline, so feather their onset below the sun. Best 1.61 / 1.48 ms. Capped 60 fps.

- **Weather.** Rain thickens the shared cloud field, cools the direct light and shortens visibility. Let two decay times drive the clearing instead of scheduling a flash. Checked a storm, one second into clearing and settled daylight at fixed steps. Matched the viewer to the 640 px bank breakpoint. Best 1.58 / 1.47 ms, 60 fps capped.

- **Water.** Reflect the same sky as the background. Advect two overlapping ripple phases along an estimate from the free surface, excluding dry neighbours. The worker sends depth, so this shows local downhill motion without exact pipe velocities. A four-second exponential in floats avoids frame-dependent drying. Checked a synthetic wet patch just after draining and after 16 seconds. Softened the first mirror-like soil. Best 1.81 / 1.92 ms on a busy machine. The first WebGL2 check dipped to 57 fps, subsequent capped checks were around 60.

- **Banks (#7).** Carry the bed curve up through each saddle, smooth only the cut shoulders and intersect the water with the bank between samples. The old fixed drop still left small teeth after the cliffs were gone. Checked identical close views on 42, 777 and 5. Their first frames have 14, 12 and 16 outlet cells above 0.06 depth respectively. All 12 dry/storm postcards and the live game on WebGPU and WebGL2 were inspected, including high and low orbit limits.
- **Final checks.** Best 2.05 / 2.45 ms at load 15, capped 60 fps in all eight live views. Capped worldMs 478–959 ms, with one uncapped 2× viewport at 1224 ms. A heavy-load run just missed the 1 ms CPU step target. Without concurrent captures the step was 0.750 ms and brushing p95 was 17.7 ms, all six metrics on target. The bank pass left untended survival at 55%. No physical phone or quiet-machine measurement.

- **High divide.** Read the headwater relief once, build a broken divide around a pass and pool mist below snow height. The first ridge hid the sun on 777. The directional light shares the visible sun azimuth but sits higher to keep the playable ground lit. Compared all 12 postcards in colour and grayscale. Best 2.27 / 2.63 ms under load, capped around 60 fps. The bank push required rebasing onto the new rules. Two loaded CPU runs missed at 1.77 and 2.02 ms, the isolated retest passed at 0.782 ms.

- **Materials.** The grayscale comparison exposed a noisy foreground. Use a wider normal on shallow fans, folded beds on rock, gravel at the wet edge and depth for transmission. Dropped the regular sine ripples for advected multiscale noise and froth weighted by local fall. The first rain curtains ended at the skyline, so blend them into the same overcast sky. At load 10.7 best 3.23 / 3.50 ms, capped 60 fps on WebGPU, one 55 fps WebGL2 reading.

- **Two landscapes.** Preserve alpine date seeds. Basin practice keys use the next uint32 range and choose the driest of twelve seeded rule forecasts with a preference for short storms. This changes the actual forecast, without changing the rates. First attempt flattened the channel on 777. Leaving two units below the wash gave outlet depths of 0.39, 0.11 and 0.35 for 42, 777 and 5. The warmup took 446–474 ms in those game views at about 60 fps. Six metrics passed including 0.765 ms simulation and 17.1 ms p95 brushing.

- **Arrival.** Use `?landscape=basin&seed=42` for mesas or `?landscape=alpine&seed=42` for the high divide. Landscape-only shortcuts default to practice 42. The launch module `src/view/arrival.ts` draws a coarse relief before loading the renderer. The second pass traces provisional channels before handing off to the actual warm rivers. The 2.75 s camera move ends with `data-landed` and a window `watershed-landed` event. Input skips the flight and reduced motion starts on the ground. The UI stream owns the index entry swap. Matched its planned 204 px phone bank in the viewer.
- **Arrival measurements.** Local Vite on a busy machine, first relief mark 79 ms in the split viewer and 182–200 ms in the current game, flight beginning at 929–1202 ms. These marks measure JS readiness, not presentation. Warm settled game 2.15 / 2.05 ms, capped 60 fps across both renderers. All seven checks including the new bot scorecard passed on the basin commit.

- **Rock and water (#18).** In matched dry and storm views of 42, 777 and 5, the regular grooves distracted from the rivers. Average the gentle grades, blend fractured beds on three axes and scatter loose stone once at cliff feet and wet cuts. Brush strokes clear affected rocks. Keep the cellular pattern off the meadows. Use two overlapping cycles of moving slopes, depth-dependent absorption, three bank probes and local surface fall for foam. Neither the current estimate nor the rock changes flow or scores. Read the planning inset from CSS.
- **Cost on the M4.** Cache static shadows and skip unchanged soil. Delayed brush shadows saved no measurable time, so keep them immediate. Headless Chrome on Metal, 150 warmup frames then best of three, waiting for WebGPU completion at load 5.3. Against 591eecf, desktop 1280×800 went from 2.19 to 2.46 ms and 390×844 at 2× from 2.19 to 2.08 ms. WebGPU and WebGL2 held about 60 fps in spring. Full runs missed only brush p95 at 18.1, 18.5 and 18.3 ms against 18 ms. With identical brush input in Vite, both 591eecf and this view measured 18.6 ms. No physical phone test. The landing crop can still leave homes offscreen.

- **Landscape and water (#19).** The first water table places fir stands or scattered basin trees in one instanced draw. Clear worked sites and leave mature trees in place during floods. Vary the pass, caprock, sun and cloud drift by seed. The USGS [mountain stream](https://www.usgs.gov/media/images/appalachian-stream) and [Colorado sandbar](https://www.usgs.gov/media/images/submerged-sandbar-adjacent-a-sandy-beach) guided the broken crests, darker pools and mixed gravel. Dropped uniform wave directions and smooth, frame-filling towers. The surface gradient estimates flow, not pipe velocity. Continue edge samples under the distant terrain to soften the aerial seam. No height or scoring changes.

- **Checks on the shared M4.** Compared 42, 777 and 5 in sun and storm on desktop and phone viewports. Against the previous view, seed 42 uncapped WebGPU completion after 150 warm frames went from 2.25 to 2.49 ms at 1280×800 and 1.99 to 2.22 ms at 390×844 at 2×. Both renderers held about 60 fps in spring. Brush p95 went from 18.4 to 18.3 ms, still above 18 ms. No physical phone test. The separate read-only inflow method (#20) passed all seven revised metrics before the view changes.

- **Homes and fields (#21).** The view now owns the marker visuals. Replace the flags and raised discs with small camera symbols and crops following the terrain triangles. A merged cottage keeps its roof height and shows a drying high-water mark from the same 3×3 footprint used by the rules. Its walls intersect the rendered flood. The overview camera keeps its own pins. Checked four planted fields on seed 1, two spring losses and the five-pin overview in headless Chrome. The desktop close-up accepted brush edits. Uncapped WebGPU completion with four fields at 1280×800 moved from 2.48 to 2.51 ms on the shared M4.

- **Sky and arrival (#23).** Start the game download while a temporary WebGL2 mesh shows the seeded relief and approximate drainage. Replace the round opening with drifting cloud fronts. In the live view, trace four depths along the view ray over a curved cloud layer so the near edge shifts against the mountains in orbit. Reuse the fine channel for cloud edges. Drawing a separate detail layer cost four extra samples. Soften glare at the sun after seed 5 clipped 6.67% of a phone frame in the first pass. The final frame clipped 0.54%.

- **Rock, vegetation and rivers (#22).** The [Canyonlands aerial view](https://science.nasa.gov/earth/earth-observatory/island-in-the-sky-canyonlands-national-park-8360/), [Zion riverside trees](https://www.nps.gov/zion/learn/nature/treesandshrubs.htm) and [Colorado rapids](https://www.usgs.gov/media/images/128-mile-rapid-colorado-river-grand-canyon) guided the changes. Break up repeated stone cells with warped bedding, grain and fine normals. Mix gravel and silt on bars. Cluster cutout branches and low scrub and break foam along local surface fall. The surface still estimates current from depth. No changes to simulation heights, orbit limits or scoring. Long triangles showed up as spokes in reverse views. Redistribute the outer mesh toward the crests and stitch rings with different vertex counts. At 256² the surround uses 53,696 vertices, down from 82,620.

- **Review (#24).** Run `node --experimental-strip-types metrics/postcards.ts /tmp/watershed-review --score` for 28 views, or use `--existing` on a saved set. Inspect high matches by eye. A repeat score of 0.99 caught a tiled control, but a ridge also produced 0.56. Checked colour and grayscale on 42, 777 and 5, both landscapes, plus close and aerial views. Some cast shadows still have angular edges in Basin. Frame p95 across the set was 16.7–17.5 ms. On the shared M4, best of three uncapped WebGPU runs after 150 frames against 134e9d3 measured 2.92 to 2.84 ms at 1280×800 and 2.53 to 2.54 ms at 390×844 at 2×. A busier rerun measured 3.67 to 4.17 and 4.24 to 4.25 ms. No physical phone measurement.

- **Ridge shadows (#25).** Basin 777 showed the same sawtooth silhouette at 1024 and 2048 shadow texels. Turning off shadows removed it. Increasing the filter radius added grain. Instead sweep two sun angles down the heightfield and soften distant occlusion on the ground, retaining contact shadows nearby. A brush updates the affected columns until the horizon agrees again. In 360 synthetic strokes across 128², 256² and 512² the result matched a full sweep. The wider penumbra approximates scattered light and can soften a small shadow inside it.
- **Distant slopes.** Add weathered sandstone shelves and spurs around the reverse orbit. Reuse filtered rock and terrain samples for cuts and exposed alpine snow. Round narrow spurs and ease the highest crests after a first pass clipped 777. No changes to simulated heights, picking or scores. At low reverse angles the foreground can still hide the river.
- **Checks against 726a4c1.** In 28 matched views the maximum repeat score went from 0.558 to 0.505, with little change in the mean. Worst frame p95 went from 17.5 to 17.7 ms. The first production brush run measured 18.2 ms. After limiting column updates, both builds measured 17.5 ms in sequence. On the busy shared M4, best of three uncapped WebGPU timings after 150 warm frames and waiting for the GPU went from 6.40 to 5.59 ms at 1280×800 and 5.51 to 4.91 ms at 390×844 at 2×. Load varied too much to infer a speedup. Both WebGPU and WebGL2 ran spring near 60 fps after orbiting and editing. No physical phone measurement.

- **Skyline and light (#26).** The Canyonlands and alpine references have long shoulders with a few sharp summits. Filter the outer mesh once by horizontal edge length, taper fine relief where samples get sparse and blend steep normals toward the broad slope above the banks. The first filter made the peaks too round. A lighter pass kept the character of the divide. Keep all playable heights fixed. Move low vapour with the valley wind and sample the same moving cloud field between the camera and the ground to modulate the shafts.
- **Checks against 9f8f9ae.** On six projected skylines the 95th percentile of the absolute second difference over four-pixel steps fell from 3.32–7.20 to 2.10–3.30 px at 1280×800. Checked 28 matched views, both renderers, orbiting, brush edits and weather clearing. Repeat scores rose on several continuous ridge edges. Worst postcard p95 was 17.4 ms. Production brushing measured 17.4 ms. Uncapped WebGPU best of three after 150 warm frames with GPU completion on the shared M4 went from 4.44 to 4.03 ms at 1280×800 and 4.91 to 4.26 ms at 390×844 at 2×. No physical phone measurement.

- **Opening flight and home framing (#27, #17).** The small WebGL preview runs on an OffscreenCanvas worker where available, with a main-thread fallback. Its 160² relief and channels approximate the catchment. Two wind layers, a shared camera path and a 700 ms dissolve carry it into the live scene. Homes are seated before the live descent. Fit the landing to the roof positions with margins for the bank and title, preferring the original river bearing when it fits. Refit the initial view on rotation until the player moves it.
- **Checks.** A 700 ms main-thread stall left 42 preview frames running in headless Chrome. Checked skip, reduced motion, WebGL2 and WebGPU. All 40 roofs projected inside the playable area across the UTC 20261220 valley, 42, 777 and 5 at 390×844 and 1280×800. These are simulated viewports.

### Stream 3: interface

- **The screen follows `design/target-frame.html`.** `src/hud/hud.ts` builds it, `src/hud/year.ts` draws the year curve from the rates in `src/weather.ts`, and `src/view/markers.ts` draws fields, their flags and the ring under the pointer.
- **The plain address is today's valley** (`challengeAt` in `src/daily.ts`), run by the worker at 256² on every device and drawn with WebGPU where it exists. `?seed=` is a practice valley.
- **Shown only when the rules exist.** Homes, the earth meter, "Start spring", the loss sentences and "Copy result" are in the target but not on screen yet. They arrive with stream 1.
- **Dropped:** the Look tool (the right button or two fingers turn the view), the little house on each field (homes will belong to the valley, not the player), the forecast bar, the end card, and the timing line unless the address has `?debug`.
- **Changed from the target:** the past fades on the year curve, not the future. Season and weather are one phrase at the top left. The flag on a dead field slides down its pole.
- **The view is centred above the cloud bank** with `camera.setViewOffset`, by half the bank's height.
- **A field is planted on release,** and only if the press stayed within 10 px and no second finger came down, so turning the view never spends one of five fields.
- **Measured, headless Chrome on Metal, M4 Air, a whole year each:** today's valley at 1280×800 gave 17,815 frames with p50 16.7, p95 16.8 and p99 17.5 ms. Practice seed 42 on the GPU at 390×844 gave 18,002 frames with p50 16.7, p95 17.6 and p99 18.4 ms. Each run had 4 frames over 25 ms, and each of those came 130 to 190 ms after one of the run's 4 screenshots.
- **`npm run metrics`:** 6 of 6 on target. Frame interval p95 while brushing was 17.7 ms on this build and 17.6 ms on the build before, minutes apart on the same machine.
- **Not checked:** a real phone, a real pinch, Safari, Firefox, or a visible window.
- **Touch, checked with real multi-touch events in headless Chrome at 390×844 (issue 8):** two fingers turn the view and pinch zooms, and neither plants a field nor digs. One finger digs and does not turn the view. A tap plants, a drag does not. 9 of 9 checks pass with the fingers landing 30 ms and 60 ms apart. Before the fix, the first finger of a two-finger turn dug 4 patches in the 30 ms before the second landed, so a finger now digs only after 90 ms alone. `window.watershed.edits` and `.view` exist for these checks.
- **Decided by Jugal (2026-12-19): every game runs the worker at 256².** `src/main.ts` no longer runs water on the GPU, so practice plays like the scored run, and `?n=` is gone. `src/gpu/water.ts` stays for `gpu.html` but the game does not import it.

- **Playable year (#17, #8).** The lightweight view entry owns arrival. Keep the HUD inert and defer edits through the frame that lands so skipping cannot dig. Use the same resolved practice key as the aerial map. The 256² worker starts with createYear, sends the warmed depth once and schedules ticks only after act accepts Start. Reset pacing on each start and publish final depth even if its buffer is in flight at a boundary. Interpolate the forecast at five run seconds per wall second only while playing.
- **Jugal's UI revision.** Replaced the bright mist bank (148 px desktop, 204 px phone in the target) with translucent dark shading behind a single 76 px row or two rows totalling 106 px plus safe area. Keep 57 px in play. Dropped the tick meter, initial zero harvest, numeric practice key and five unexplained shapes. Show the annual earth allowance as a percentage and name the homes kept safe. Drawing a shovel, a bank and a seedling makes room for a clearly separated forecast. Hover, focus or tap for plain-language explanations. A light Start button leaves pink for the selected tool, playhead and field flags.
- **Touch.** A stationary first finger could dig during a delayed two-finger gesture in the 375×812 WebGL2 check. Keep 90 ms for deliberate drags, allow 230 ms for stationary presses. Headless Chrome passed two-finger rotate and zoom without edits at 30 and 60 ms spacing with each tool, skip, plant drag rejection, one-finger fill and mouse digging. Captured 42, 777 and 5 at 1280×800, 390×844 and 375×812 (basin). Emulation only, no physical phone.
- **Results.** Two daily Chrome runs with the same two fields stopped at 100, 200 and 300 forecast seconds and returned the same 3 homes, 146.64 harvest and 366.34 earth moved. Final run under concurrent metrics load took 20.68, 20.08 and 20.71 s. Verified local first result, every loss sentence and the selectable fallback for a denied clipboard. Tested the successful copy path with a stub. The view and UI benchmarks overlapped, so their CPU timings are unsuitable for baseline comparisons.
- **Metrics.** 6/7 in the full run. Brushing p95 16.9 ms, best strategy 5/7 seeds. The CPU step missed at 2.08 ms during concurrent benchmarking. After both jobs finished, the quick rerun passed 4/4 including 0.780 ms per step. Load average still high.
- **Valley selection and spacing (#17 follow-up).** Move Start below the season and weather. Its visible height is 34 px with a 44 px target. Put tools and remaining earth at lower left and the forecast at lower right. At 1280 px the forecast is 410 px wide. At 390 px it is 185 px wide with a 31 px gap from the tools, and the budget sits below the tools. The valley name opens a native dialog during planning, also available from results. Keep the player's seed in the address across reloads. The view and worker use the same resolved key. Tested Basin 42, Alpine 777, seed zero, invalid input, shuffle, cancel after edits, keyboard navigation, returning to the daily game and the year-end route. Checked touch targets down to 320 px in Chrome emulation.
- **Home overview (#17 follow-up).** In the previous landing view, 14 of 30 rooftops fell outside the 390×844 frame across Alpine and Basin seeds 42, 777 and 5. Pulling the camera back by half only cleared 21 of 30. Keep the opening shot. The safe count opens a separate camera during planning, leaving the orbit and tool intact. Frame the rendered roof tips between the heading and the tallest explanation. A wider lens on portrait screens keeps the camera below much of the storm haze. Checked all five pins and return to the original view across both landscapes and three seeds at 1280×800, 390×844, 320×568 (WebGL2) and 844×390 in Chrome.
- **Seasonal pauses.** Only show the last season's new flood count, counting the boundary tick with the season that ended. Keep the field notices separate and the complete history at year-end. Open on the latest flooded home. Mark flooding with waves, safe homes with roof outlines and the selected loss with a ring. Show one verbatim explanation from the rules and one suggestion. Rain and storms suggest an uphill bank with the downhill side open. In dry weather check for trapped water before digging. The rules record exposure and weather, not a flow path. If less than 1% of the earth remains or all homes flooded, give next-year advice. Seed 1 lost two homes in spring and a third in summer. Also checked isolated fixtures for a boundary loss, a quiet season after a flood, simultaneous field and home losses, depleted earth and all homes lost.
- **Checks.** The build and 31 tests passed. All seven metrics met their targets. Brushing p95 was 17.4 ms and the best simulation step was 0.781 ms. Other checks ran during parts of the benchmark, so avoid reading a trend into small differences. Phone checks used emulation.
- **Where the water came from (#20, #17).** During play the worker reads the signed net flow across the twelve edges of each 3×3 footprint at rule ticks. Keep the strongest incoming edge in the wet spell that cost a home, or the season's strongest for a survivor. At that instant, follow positive upstream edges for up to 35 crossings or 24 cells without revisiting a cell. Send one small set of paths at the boundary. The blue arrows show one measured local approach. Several sources can contribute to a flood. A later edit changes the surface under the line but never rewrites the record.
- **Where to work.** Pick a home to inspect it. A radius-four brush and a dashed centreline replace the paragraph of advice. Try a bank across the uphill approach, always open below, or search for a lower outlet clear of the incoming trace. The first drain sketch on Alpine 1 crossed into the water at the edge of the brush. Check the entire digging footprint now. Never draw suggestions through homes or fields. Keep the stroke fixed while brushing and refresh on reopening. Flooded homes and year-end views are read-only.
- **Observed limits.** Checked Alpine and Basin 1, 5, 42 and 777 before spring. All 40 homes had a bank option. Six lacked a dry outlet, so omit that guide. Applying the five proposed spring banks on Alpine 1 with the normal rules (one 0.7 fill per sample, 1,231.47 earth total) saved all five through autumn. Leaving that seed alone saved two. Players choose the height and results vary by valley.
- **Trace checks.** On seed 1, replayed a year with tracing and one without it. Checked 9,838 directed crossings in 447 recorded samples for positive net flow, continuity, a unique visit to each cell and termination on the footprint. The full depth and terrain arrays and game state agreed after each season. Tested two-finger cancellation, drawing both tools and returning to the original orbit at 390×844, 320×568 (WebGL2), 844×390 and 1280×800. Played a Chrome year with a guided summer edit, checked the frozen clock at the brush and opened the read-only map from the result.
- **Checks on 85b366d.** The production build and all 31 tests passed. The simulation step was 0.915 ms and all three accuracy checks met their targets. Stopped this copy of the full metrics run during untended games after confirming that another copy was running and system load had exceeded 100. No fresh full scorecard or brush timing for this UI revision.
- **Homes in danger (#17 follow-up).** During play the cottage windows light up and cast amber ripples on the wet bank. In the first pass too much of the dry ground turned orange. Fit the reflection to the bank and water mesh, dim it over dry land and let the cottage and nearby trees occlude it. Keep the camera still and the HUD unchanged. A house outside the frame stays outside the frame, particularly in portrait. Reserve the rust wave for a confirmed loss.
- **When to warn.** Read the same nine cells as the flood rule. Light starts above a quarter of standing depth and reaches full strength at the threshold. Smooth sudden rises and let the light fade as water recedes. No pulse. Extinguish it on loss, pause or year-end. In a local replay of the 3×3 means sampled at 20 Hz on Alpine 1, 2, 5, 42 and 777 and Basin 42, all 14 losses had a warning. The final spell above 30% opacity began 0.73–4.88 seconds before loss at normal speed. Nine of the 16 surviving homes also reached that brightness. The light shows current exposure, which can be temporary.
- **Live checks.** Viewed seeds 1, 5, 42 and 777 at 1280×800 and 390×844 in Chrome, including reduced motion and a WebGL2 run. Phone sizes were emulated. Seed 5 shows the same endangered cottage on both screens. Seed 777's first loss falls outside the starting view. Build and 31 tests passed. All seven benchmark targets passed, with a 0.866 ms simulation step and a 17.2 ms brushing frame interval at p95.
- **Offscreen homes (#17 follow-up).** In Alpine 777 the first cottage lost in spring lies beyond the right edge even at 1280×800. Carry its amber light onto that edge only during play. Use the existing home shape and a small outward point. The first 100 px glow took up too much of the phone view. Tighten it to 78 px along the edge and keep the centre of the house 19 px in from the side. The light lets touch and mouse gestures through.
- **Direction and visibility.** Project the roofs after the camera settles for each frame. Keep one cue per edge, positioned by the relative strengths of the lights on that side, as bright as the strongest. Point down for a home directly behind the player. Leave space for the forecast and home count. Turning toward a roof hands back to its windows and reflection as it enters the frame. A ridge or tree hiding an in-frame roof does not trigger a cue.
- **Edge checks.** On the same summer water snapshot in Alpine 42 the right edge lit up at 390×844 and cleared at 1280×800. Alpine 5 kept its visible cottage light alone at both sizes. In Alpine 1 a two-finger turn brought the threatened home into view and cleared the left light. Checked zoom, rotation to 844×390, both renderers, reduced motion, the summer pause and all four projection directions. Used emulated phone sizes. The production build and 31 tests passed.
- **Benchmarks.** Six of seven met target on the full run. Brushing p95 was 17.6 ms. The simulation step took 1.48 ms with other tests running, then 1.28 ms just after the full run. At lower load the quick checks passed four of four, including 0.832 ms per step. Load was still 5.4, so avoid drawing a timing trend from this run.
- **Tap a light (#8, #17).** A shared edge points to the strongest live warning at the moment of contact. Hold that choice until release, even if two homes change rank. Give the small house and pointer a 48 px square button. The button and canvas share the orbit controls. A second finger, a drag past 10 px, a cancelled pointer or a wheel gesture discards the tap. Enter and Space work on the focused button.
- **Camera.** Turn along the shorter arc and move the orbit centre toward the roof. A tight orbit can put the home behind the player, so cap the turn at 1.1 radians and cover the remaining distance by shifting the centre. Ease over 0.36–0.56 seconds at normal frame rates. Honour reduced motion in a single frame. Keep the river running. Manual input interrupts the move, and pulling back restores the original orbit centre. No extra controls.
- **Focus checks.** On seed 777 a phone tap during live play moved the camera to the riverside cottage before the flood. Checked 5, 42 and 777 in Chrome at 390×844 and 1280×800. Tested a shared light changing rank under the finger, a second tap, a pinch starting on the light, drag-out-and-back, cancellation, desktop click, Enter, reduced motion, wheel interruption, the home map and all three terrain tools. Phone tests used touch emulation. With 30 sampled roofs, five initial headings and three starting distances, all 450 projections put the roof inside the phone frame and zooming back restored the orbit centre. This geometry check excludes terrain occlusion. Build and 31 tests passed.
- **Performance.** Six of seven full checks passed, including 17.3 ms brushing p95. Simulation missed at 2.91 ms per step. On the quick rerun all four checks passed with a 0.756 ms step. Both runs started under high load (22.8 and 16.3), so timing comparisons are unreliable.
- **Tap to return (#8, #17).** Save the pivot, bearing, tilt and zoom of the view the player left. Tapping the focused roof takes the shortest arc back. If the player visits another home, return through those views in reverse order. Keep the saved view until the return finishes so a pinch can interrupt it. Zooming back to the broad valley clears the visits. Reduced motion restores the view in one frame.
- **Return target.** Project the roof where it is now, even after the light goes out or the house floods. Give it a 28 px tap radius and show a pointer on desktop. A press on that roof can cross a season boundary. In planning, wait for a deliberate drag before painting there. Checked Dig, Fill and Plant with long presses, no earth used and no fields added. Verified a custom starting view, nested visits, cancellation, a pinch, a desktop click and a live return on 777 while spring continued. At 390×844, seeds 5, 42 and 777 recovered their earlier angle, tilt and distance. Also checked those valleys at 1280×800. Phone tests used Chrome touch emulation.
- **Return checks.** The production build and 31 tests passed. All seven benchmark targets passed, including the 0.756 ms simulation step and 17.4 ms brushing p95. Other tests overlapped part of the run.
- **Visible homes (#8, #17).** Tap a roof or its floating symbol in planning or play. Use the nearest projected target within 24 CSS pixels for touch, 15 for a mouse and 28 for the return. Check the sightline to the roof so a hidden cottage leaves the ridge in front of it editable. Approach a visible roof from its current distance and keep the wider view for an edge warning. Both gestures share the same return history.
- **Gesture checks.** Checked Alpine seeds 5, 42 and 777 and Basin 42 at 390×844 with Chrome touch emulation, plus desktop 777 at 1280×800. Tested a distant symbol, nearby roofs, two successive visits and returns, reduced motion, resize, cancellation, a pinch, all three tools and a drag starting on a cottage. The production build and all 33 tests passed on ce12c89 with the UI change.
