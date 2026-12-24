import assert from "node:assert/strict";
import test from "node:test";
import { RANGES_BUCKETS } from "../src/engine/buckets.ts";
import { buildSvtTileIndex, SVT_TILE_COUNT } from "../src/engine/svtIndex.ts";
import { readCache, writeCache } from "../src/engine/valleyCache.ts";
import { levels, resolve } from "../src/reach/calendar.ts";
import { LEVEL_SEEDS, resolveSeed } from "../src/reach/levelSeeds.ts";
import { action } from "../src/reach/plan.ts";
import { advance, prepare, restoreRun, snapshotRun, start } from "../src/reach/season.ts";
import { generateTerrain } from "../src/terrain.ts";
import { createIncision, incision } from "../src/view/cuts.ts";
import { buildRangesGeometry } from "../src/view/ranges.build.ts";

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
