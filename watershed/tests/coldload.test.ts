import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { RANGES_BUCKETS } from "../src/engine/buckets.ts";
import { isValidScenePrepCache, scenePrepTransferables, type ScenePrepCache } from "../src/engine/scenePrepCache.ts";
import { buildSvtTileIndex, joinSvtTileIndices, SVT_TILE_COUNT } from "../src/engine/svtIndex.ts";
import { readCache, writeCache } from "../src/engine/valleyCache.ts";
import { levels, resolve } from "../src/reach/calendar.ts";
import { headwaters } from "../src/reach/headwaters.ts";
import { kernel } from "../src/reach/kernel.ts";
import { LEVEL_SEEDS, resolveSeed } from "../src/reach/levelSeeds.ts";
import { action } from "../src/reach/plan.ts";
import { advance, prepare, replay, restoreRun, snapshotRun, start, warmYear } from "../src/reach/season.ts";
import { finishSurvey, prepareSurveyBase } from "../src/reach/survey.ts";
import { createTerrainKernel } from "../src/reach/terrainKernel.ts";
import { generateTerrain, withTerrainKernel } from "../src/terrain.ts";
import { createIncision, incision } from "../src/view/cuts.ts";
import { computeLandRange } from "../src/view/horizon.ts";
import { buildRangesGeometry } from "../src/view/ranges.build.ts";
import { applyGeologyRange, evalGeologySlice, findActiveGeologyMidpoint, smooth1024 } from "../src/view/surveyMesh.ts";

test("ranges.build produces valid geometry, unit normals, and complete spatial partition", () => {
  const n = 256;
  const heights = generateTerrain(n, 42);
  const out = buildRangesGeometry({
    n,
    cell: 1,
    key: 42,
    basin: false,
    bearing: 0.1,
    balance: 0,
    warmth: 0.5,
    heights,
    palette: {
      grass: [0.2, 0.3, 0.1],
      rock: [0.1, 0.1, 0.1],
      ice: [1, 1, 1],
      slate: [0.1, 0.1, 0.2],
      dry: [0.5, 0.4, 0.1],
      moss: [0, 0.1, 0.1],
    },
    withBuckets: true,
  });

  const vertCount = out.position.length / 3;
  assert.ok(vertCount >= 60000, `expected >=60k verts, got ${vertCount}`);
  assert.equal(out.normal.length, out.position.length);
  assert.equal(out.color.length, out.position.length);
  assert.equal(out.riverbed.length, vertCount);
  assert.equal(out.exposure.length, vertCount);
  assert.equal(out.indices.length % 3, 0);
  assert.ok(out.bucketData, "expected prebuilt bucketData");
  assert.equal(out.bucketData.buckets.length, RANGES_BUCKETS);
  assert.equal(out.bucketData.sourceIndices.length, out.indices.length);

  let bucketIndexSum = 0;
  for (const bk of out.bucketData.buckets) {
    bucketIndexSum += bk.count;
    if (bk.count > 0) {
      assert.ok(Number.isFinite(bk.minX) && bk.minX <= bk.maxX);
      assert.ok(Number.isFinite(bk.minY) && bk.minY <= bk.maxY);
      assert.ok(Number.isFinite(bk.minZ) && bk.minZ <= bk.maxZ);
    }
  }
  assert.equal(bucketIndexSum, out.indices.length);

  // Spot-check unit normal lengths.
  for (let i = 0; i < vertCount; i += 97) {
    const len = Math.hypot(out.normal[i * 3], out.normal[i * 3 + 1], out.normal[i * 3 + 2]);
    assert.ok(Math.abs(len - 1) < 1e-4, `expected unit normal at ${i}, got ${len}`);
  }
});

test("buildSvtTileIndex covers every triangle on a regular mesh across 256 SVT tiles", () => {
  const half = 127.5;
  const pos = new Float32Array([
    -100, 0, -100,
    -90, 0, -100,
    -90, 0, -90,
    90, 5, 90,
    100, 5, 90,
    100, 5, 100,
  ]);
  const idx = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const built = buildSvtTileIndex(pos, idx, half);
  assert.equal(built.tileStarts.length, SVT_TILE_COUNT);
  assert.equal(built.tileCounts.length, SVT_TILE_COUNT);
  assert.ok(built.packed.length >= 6);
  let total = 0;
  for (let t = 0; t < SVT_TILE_COUNT; t++) total += built.tileCounts[t];
  assert.equal(total, built.packed.length);
});

test("valleyCache degrades silently when IndexedDB is unavailable", async () => {
  const hit = await readCache("survey:42");
  assert.equal(hit, null);
  await writeCache("survey:42", { test: true });
});

test("levelSeeds stays 100% synchronized with levels.json and resolve()", () => {
  assert.deepEqual(
    [...LEVEL_SEEDS],
    levels.map((l) => l.seed),
  );
  for (const [req, practice] of [
    [42, true],
    [7668520166, true],
    [20280403, true],
    [20261220, false],
    [20261225, false],
    [20270115, false],
    [123456, true],
  ] as const) {
    assert.equal(resolveSeed(req, practice), resolve(req, practice).level.seed);
  }
});

test("createIncision lookup tables match incision() bit-for-bit", () => {
  for (const [basin, seed] of [
    [false, 20280403],
    [true, 7668520166],
  ] as const) {
    const fast = createIncision(basin, seed);
    for (let i = 0; i < 2000; i++) {
      const x = ((i * 73) % 255) - 127.5;
      const z = ((i * 137) % 255) - 127.5;
      const h = (i % 50) + 0.3;
      const bank = ((i % 7) - 3) * 0.2;
      const grade = 0.25 + (i % 20) * 0.08;
      const u = Math.cos(i), v = Math.sin(i);
      const orphan = (i % 10) * 0.08;
      const a = incision(basin, seed, x, z, h, bank, grade, u, v, orphan, h, h - 0.5);
      const b = fast(x, z, h, bank, grade, u, v, orphan, h, h - 0.5);
      assert.equal(b, a);
    }
  }
});

test("snapshotRun and restoreRun reproduce identical post-start water and rules state", () => {
  const m = resolve(20280403, true);
  const act0 = action(m, { site: m.level.sites[0].id, raised: [m.level.homes[0].id] });
  const cold = prepare(m);
  const snap = snapshotRun(cold.run);
  const restored = restoreRun(m, snap);
  start(cold.run, act0);
  start(restored.run, act0);
  advance(cold.run, 240);
  advance(restored.run, 240);
  assert.deepEqual(restored.run.game.homes, cold.run.game.homes);
  assert.deepEqual(restored.run.game.farms, cold.run.game.farms);
  assert.equal(restored.run.game.harvest, cold.run.game.harvest);
  for (let i = 0; i < cold.sim.depth.length; i++) {
    assert.equal(restored.sim.depth[i], cold.sim.depth[i]);
  }
});

test("terrain.wasm matches JS generateTerrain(256) and generateTerrain(1024) bit-for-bit (0 ULP)", async () => {
  const wasmMod = await WebAssembly.compile(readFileSync(new URL("../src/reach/terrain.wasm", import.meta.url)));
  const tk = createTerrainKernel(wasmMod);
  for (const [n, seed] of [
    [255, 20280403],
    [255, 7668520166],
    [256, 20280403],
    [256, 7668520166],
    [1024, 20280403],
    [1024, 7668520166],
  ] as const) {
    const js = generateTerrain(n, seed);
    const wa = tk.generate(n, seed);
    const a = new Uint32Array(js.buffer);
    const b = new Uint32Array(wa.buffer);
    assert.equal(b.length, a.length);
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) assert.fail(`0-ULP mismatch at n=${n} seed=${seed} idx=${i}: js=${js[i]} wasm=${wa[i]}`);
    }
    if (n === 256) {
      assert.deepEqual(tk.lastLandRange(seed), computeLandRange(seed), `lastLandRange mismatch for seed=${seed}`);
      assert.equal(tk.lastLandRange(seed + 1), undefined, "stale seed must not match lastLandRange");
    }
    if (n === 1024) {
      assert.equal(tk.smooth1024(wa, 0.1), undefined, "non-integer reach must fall back to JS");
      for (const reach of [1, 3, 7]) {
        const jsSmooth = smooth1024(js, reach);
        const waSmooth = tk.smooth1024(wa, reach);
        const sa = new Uint32Array(jsSmooth.buffer);
        const sb = new Uint32Array(waSmooth.buffer);
        assert.equal(sb.length, sa.length);
        for (let i = 0; i < sa.length; i++) {
          if (sa[i] !== sb[i]) {
            assert.fail(`smooth1024(r=${reach}) 0-ULP mismatch seed=${seed} idx=${i}: js=${jsSmooth[i]} wasm=${waSmooth[i]}`);
          }
        }
      }
    }
  }
});

test("2-way parallel finishSurvey matches single-threaded finishSurvey bit-for-bit", async () => {
  const wasmMod = await WebAssembly.compile(readFileSync(new URL("../src/reach/terrain.wasm", import.meta.url)));
  const pipesMod = await WebAssembly.compile(readFileSync(new URL("../src/reach/pipes.wasm", import.meta.url)));
  const tk = createTerrainKernel(wasmMod);
  const seed = 20280403;
  const year = withTerrainKernel(tk, () => warmYear(seed, { survey: kernel(pipesMod, true), live: kernel(pipesMod) }));
  const src = headwaters(year);
  const fine = tk.generate(1024, seed);

  const single = finishSurvey(prepareSurveyBase(seed, src.bed, src.mask, year.game.homes), fine);

  const parBase = prepareSurveyBase(seed, src.bed, src.mask, year.game.homes);
  const fields = { local: smooth1024(fine, 1), mass: smooth1024(fine, 3), region: smooth1024(fine, 7) };
  const count = parBase.refined.position.length / 3;
  const mid = findActiveGeologyMidpoint(parBase.refined.uv, parBase.mask);
  const secondHalf = evalGeologySlice(
    seed,
    mid,
    count,
    parBase.refined.position.slice(mid * 3, count * 3),
    parBase.refined.uv.slice(mid * 2, count * 2),
    parBase.refined.exposure.slice(mid, count),
    parBase.refined.shoulder.slice(mid, count),
    parBase.mask,
    fine,
    fields,
    true,
  );
  const mix = new Float32Array(count);
  const cut = new Float32Array(count);
  applyGeologyRange(seed, 0, mid, parBase.refined, parBase.mask, fine, fields, mix, cut);
  const parallel = finishSurvey(parBase, fine, { fields, preEvaluated: { mix, cut, secondHalf }, kernel: tk });

  assert.deepEqual(parallel.rows, single.rows);
  assert.deepEqual(parallel.indices, single.indices);
  assert.deepEqual(parallel.position, single.position);
  assert.equal(parallel.normal.length, single.normal.length);
  assert.deepEqual(parallel.normal, single.normal);
  assert.deepEqual(parallel.boundingSphere, single.boundingSphere);
  assert.deepEqual(parallel.tileRowOffsets, single.tileRowOffsets);

  // Also verify 6-way parallel stripe SVT tile index matches single-threaded buildSvtTileIndex bit-for-bit.
  const fullSvt = buildSvtTileIndex(single.position, single.indices, 127.5);
  const partials = Array.from({ length: 6 }, (_, p) =>
    buildSvtTileIndex(single.position, single.indices, 127.5, p, 6, single.tileRowOffsets),
  );
  const joinedSvt = joinSvtTileIndices(partials);
  assert.deepEqual(joinedSvt.tileStarts, fullSvt.tileStarts);
  assert.deepEqual(joinedSvt.tileCounts, fullSvt.tileCounts);
  assert.deepEqual(joinedSvt.packed, fullSvt.packed);
});

test("optimized pipes.wasm + terrain.wasm match pure JS replay bit-for-bit across Alpine & Basin", async () => {
  const wasmMod = await WebAssembly.compile(readFileSync(new URL("../src/reach/terrain.wasm", import.meta.url)));
  const pipesMod = await WebAssembly.compile(readFileSync(new URL("../src/reach/pipes.wasm", import.meta.url)));
  const tk = createTerrainKernel(wasmMod);
  // Full 3-season 14,400-step replay on Alpine
  const mAlpine = resolve(20280403, true);
  const actAlpine = action(mAlpine, { site: mAlpine.level.sites[0].id, raised: [mAlpine.level.homes[0].id] });
  const jsAlpine = replay(mAlpine, actAlpine);
  const wasmAlpine = withTerrainKernel(tk, () =>
    replay(mAlpine, actAlpine, { survey: kernel(pipesMod, true), live: kernel(pipesMod) }),
  );
  assert.deepEqual(wasmAlpine.game.result, jsAlpine.game.result);
  assert.deepEqual(wasmAlpine.game.losses, jsAlpine.game.losses);
  assert.equal(wasmAlpine.game.harvest, jsAlpine.game.harvest);

  // Multi-weather 1,200-step replay on Basin (covers dry-pair skip, rain, evap, and exact deficit)
  const mBasin = resolve(7668520166, true);
  const actBasin = action(mBasin, { site: mBasin.level.sites[0].id, raised: [mBasin.level.homes[0].id] });
  const jsBasin = prepare(mBasin);
  const wasmBasin = withTerrainKernel(tk, () =>
    prepare(mBasin, { survey: kernel(pipesMod, true), live: kernel(pipesMod) }),
  );
  start(jsBasin.run, actBasin);
  start(wasmBasin.run, actBasin);
  advance(jsBasin.run, 1200);
  advance(wasmBasin.run, 1200);
  assert.deepEqual(wasmBasin.run.game.homes, jsBasin.run.game.homes);
  assert.deepEqual(wasmBasin.run.game.farms, jsBasin.run.game.farms);
  assert.equal(wasmBasin.run.game.harvest, jsBasin.run.game.harvest);
  for (let i = 0; i < jsBasin.sim.depth.length; i++) {
    assert.equal(wasmBasin.sim.depth[i], jsBasin.sim.depth[i]);
  }
});

test("scenePrepCache validates packed snapshots and collects unique transferables", () => {
  const mkBatch = (n: number) => ({
    matrices: new Float32Array(n * 16),
    colors: new Float32Array(n * 3),
    ids: new Int32Array(n),
  });
  const snap: ScenePrepCache = {
    talus: mkBatch(10),
    floodplainDist: new Float32Array(256 * 256),
    floodplainSurf: new Float32Array(256 * 256),
    trees: mkBatch(20),
    scrub: mkBatch(15),
    canopy: new Uint8Array(256 * 256 * 4),
    habitatHorizonRA: new Uint8Array(256 * 256 * 2),
    habitatMoisture: new Uint8Array(256 * 256),
    clearedSites: "-100,200;150,-300",
    populateBlocks: [mkBatch(4)],
    populateChips: mkBatch(30),
    habitatGB: new Uint8Array(256 * 256 * 2),
    footprints: new Uint8Array(512 * 512),
  };
  assert.equal(isValidScenePrepCache(snap), true);
  assert.equal(isValidScenePrepCache({ ...snap, canopy: new Uint8Array(16) }), false);
  assert.equal(isValidScenePrepCache({ ...snap, clearedSites: 12 as unknown as string }), false);
  const transfers = scenePrepTransferables(snap);
  assert.ok(transfers.length >= 15);
  assert.equal(new Set(transfers).size, transfers.length);
});
