# Watershed rendering plan

Status: direction set by Jugal on 2026-12-20. Steps 0 to 3 are built on branch `claude/land-lod` (issue 63). Occlusion was measured and dropped. Later steps are proposed, not approved one by one.

## Goal

A rendering system that draws only what the current frame needs and prepares what the next frames will need in the background, on every core and the GPU. Rich, high-resolution picture and simulation for as few resources as possible. The startup sequence already works this way. This extends the principle to the whole game.

Jugal allows C++ or Rust compiled to WebAssembly where it pays.

## Decisions so far

1. WebGPU gets the new detail. WebGL2 keeps today's picture.
2. First build after the timers: land triangles that follow the camera.
3. Build a small version of our own on what three.js r187 already ships, not a library and not a full Rust pipeline yet.

## Measured baseline

One-dam build, Alpine seed 42, planning view, 1280 x 800, WebGPU, M4 Air, headless Chrome on Metal. The machine was busy with other agents, so GPU times are rough.

| Per frame | Value |
|---|---|
| Triangles | 1.9 to 2.3 million |
| Draw calls | 22 to 42 |
| Instances | 11,885 |
| GPU time at a full 1280 x 800 canvas | 11 to 27 ms by camera pose |
| Main-thread script | 0.2 to 2.4 ms |

- The surveyed land is one draw of 773,668 triangles at every distance.
- Hiding the land saved 5 to 20 ms of GPU time by pose.
- The land alone cost 4 to 9 ms at one sixteenth of the pixels, so that part is triangles, not shading.
- Other large draws: rock blocks 238,000 triangles, grass 237,000, trees 225,000, surrounding ranges 163,000, stones 131,000, water 76,000.
- The game caps its canvas at 1.02 megapixels and stretches it to the screen.
- Nothing picks detail by distance. No compute culling, no indirect draws.

Repeat with `node --experimental-strip-types checks/gpu-cost.mjs http://127.0.0.1:<port>/ <out-dir> --hide` on a quiet machine.

## What the web can run

- Shipped in three.js r187: compute shaders, indirect draws, GPU timestamp queries, occlusion queries, a temporal upscaler (`TAAUNode`), and the meshoptimizer cluster builder and simplifier as WebAssembly.
- Missing from WebGPU: mesh shaders and standard multi-draw indirect. Nanite's software rasterizer is out. Clusters picked per frame by screen size work with ordinary drawing.
- WebGL2 has no compute shaders or indirect draws.
- The game already compiles Rust to WebAssembly with SIMD for the water solver (`src/reach/pipes.rs`, `compile.sh`).
- The site deploys to GitHub Pages, which cannot send the headers that shared memory between workers needs. A service worker can add them. Moving buffers between workers needs nothing.

## The design

One scheduler decides each frame what the pixels need and which core or GPU pass provides it.

1. **Tiles with versions.** Land, vegetation, rock, shadow and water are cut into tiles. Each tile has several versions from fine to coarse.
2. **The GPU picks.** A compute pass tests every tile for size on screen and for being hidden behind terrain (against a depth pyramid of the previous frame), picks a version and writes the draw lists for indirect draws.
3. **The GPU reports what it lacked.** A small readback, one frame late, lists tiles it wanted at a finer version than it had.
4. **The year is simulated ahead.** The plan is committed once and the year plays with no input, so a worker runs the 256 solver ahead of the picture. Where water will be is known, not guessed. It drives which wet land, fine water and foam tiles to prepare.
5. **The camera is predicted** from its motion and from scripted moves (flyover, focus glides).
6. **A pool of workers builds ahead.** Rust as WebAssembly on (cores minus 2) workers: fine terrain tiles, coarser versions, vegetation placement. Results move to the main thread as transferable buffers.
7. **A fixed upload allowance per frame**, in bytes and in milliseconds, so new detail never stalls a frame.
8. **A controller spends the budget.** GPU timers per pass adjust the allowed pixel error and densities to hold 60 fps, and spend spare time on native resolution through the temporal upscaler.

### High-resolution simulation

The 256 solver stays the one every player is scored on (Jugal, 2026-12-19: one grid for everyone, bit-identical replay). A fine water layer runs on the GPU only in tiles where water is on screen, driven by the 256 flow, and never feeds the rules. `DESIGN.md` records 0.68 to 0.71 ms per step at 1024 for the earlier GPU water test.

### High-resolution geometry

Fine terrain is generated per tile near the camera instead of for the whole map. The film export to EEVEE and Cycles reads the same tiles at their finest version. This is the detail track of `GENERATOR-PLAN.md`: detail never moves the 256 bed.

## Steps

Each step ships on its own with before and after numbers from `checks/gpu-cost.mjs`.

0. **GPU timers and a cost check.** Built: `?gpu-time`, `window.watershed.gpuMs`, `checks/gpu-cost.mjs`.
1. **Land tiles with versions.** Built: `src/view/terrainDetail.build.ts`. See the results below.
2. **Worker pool.** Built for the tile build: rows shared across (cores minus 2) workers, at most 6, joined in order. No job queue or upload allowance yet; they come with the first work that streams.
3. **GPU picking.** Built: `src/view/allocate.ts` and `terrainDetail.ts`. Land tiles, trees, scrub, loose stone, rock and grass draw through indirect draws chosen by compute each frame. WebGL2 draws everything but grass, which keeps its CPU rule. Occlusion behind terrain was measured and dropped: at reachable camera angles the land hides 0.6 to 14% of itself and about 1% of trees.
4. **Prediction.** The year simulated ahead at commit, and camera prediction.
5. **Fine terrain per tile** near the camera, shared with the film export.
6. **Fine water on the GPU** where water is on screen.
7. **Temporal upscale to native and the budget controller.**

## Step 1 results

Alpine seed 42, 1280 x 800. Triangle counts are exact. GPU times are from a busy machine.

| Pose | Land triangles before | After |
|---|---|---|
| Landing | 773,668 | 153,718 |
| Overview | 773,668 | 157,538 |
| Low | 773,668 | 151,097 |
| Close | 773,668 | 20,852 |

- Picture, with scene motion stopped: the foreground matches exactly. Distant slopes differ by a mean of 0.05 to 0.44 out of 255.
- GPU time over a 12 second orbit and zoom on WebGPU: median 17.5 to 17.9 ms before, 10.6 to 13.2 ms after.
- GPU time per pose on WebGL2: 2 to 5 ms lower.
- Building the tiles takes 0.9 s in a worker. The whole land is drawn until they arrive.
- Picking costs 0.14 ms of script per frame and uploads about 0.8 MB per frame while the camera moves. Step 3 moves that to the GPU.
- The 41 unit tests, the build and `npm run dam:play` pass. Browser, replay and comparison agree.
- The coarsest version stops at the 256 lattice (about 155,000 triangles for the whole map), because the water lies on it.
- The film export must read the mesh named `Land shadow`. The visible land now holds only the tiles in view.

## Steps 2 and 3 results

Alpine seed 42, 1280 x 800, WebGPU, load average 25 to 33 from other agents. "Everything" draws every triangle in the same session, alternating with the allocated frames.

- Over a 12 second orbit and zoom, median GPU time was 17.0 and 19.0 ms for everything, 9.2 and 10.3 ms allocated.
- Four still poses, everything to allocated: 13.3 to 10.1, 11.0 to 9.0, 19.5 to 11.1 and 8.9 to 7.3 ms.
- At the landing pose the frame holds 6.7 million triangles and draws about 0.9 million.
- The land's 0.8 MB per frame index upload during camera motion is gone. About 0.49 MB per frame remains, from grass.
- With everything drawn the picture matches the step 1 commit exactly. Allocated, it matches the CPU-picked land of step 1 to within 0.004 of 255.
- Tiles built in 1.5 s on 6 workers against 3.6 to 4.1 s on one, on the busy machine. The pooled build equals the single build table for table on seeds 42 and 7.
- `?allocation` shows triangles drawn per object, each land tile shaded by the share of its triangles drawn, GPU time and the build.
- Basin 7 runs without errors. `dam:play` passes at 59.9 fps.

## What to do next

The ground shader is now most of each frame: with a plain material on the land the landing frame fell from 22.2 to 7.7 ms. Two ways to cut it, which can combine:

- **Temporal upscaling.** Draw at about 0.6 of the canvas and rebuild full resolution from previous frames, inside the existing resolution budget. Leaves `ground.ts` alone. Risks softness and ghosting on rain, water and swaying grass.
- **Bake the ground.** Evaluate the slow, static part of the ground shader into a texture cache around the camera, refreshed in the background, and keep wetness, storm and wind live. The biggest saving and the AAA answer, but it restructures `ground.ts`, which other agents change daily and the film reads.

## Open decisions

1. Shared memory between workers: transferable buffers only (chosen 2026-12-20).
2. A live allocation view behind a URL flag (chosen 2026-12-20, built as `?allocation`).
3. Fine water on the GPU after land and vegetation (chosen 2026-12-20).

## Constraints to respect

- Rendering only. No rule, score or replay may change. Picking, shadows and the water read the full mesh.
- Land must never rise above the 256 bed where water is, or it hides shallow water.
- View files belong to Stream 2 under `AGENTS.md`. Claim an issue before editing.
- GPU numbers count only from a quiet machine.
