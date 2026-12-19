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
