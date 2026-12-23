import assert from "node:assert/strict";
import test from "node:test";
import { RANGES_BUCKETS } from "../src/engine/buckets.ts";
import { buildSvtTileIndex, SVT_TILE_COUNT } from "../src/engine/svtIndex.ts";
import { readCache, writeCache } from "../src/engine/valleyCache.ts";
import { generateTerrain } from "../src/terrain.ts";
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
