import assert from "node:assert/strict";
import test from "node:test";
import { earthCost, patch, trySpend } from "../src/earthworks.ts";
import { brush, flatten } from "../src/terrain.ts";
import { act, createYear } from "../src/year.ts";
import { EARTH_LIMIT } from "../src/tuning.ts";

const n = 32;
const slope = () => Float32Array.from({ length: n * n }, (_, i) => 10 + (i % n) * 0.5);

test("digging and filling both cost, and reversing a stroke costs again", () => {
  const h = slope(), start = h.slice();
  const rect = brush(h, n, 16, 16, 5, 2);
  const fill = earthCost(patch(start, n, rect), patch(h, n, rect));
  assert.ok(fill > 0);
  const filled = h.slice();
  brush(h, n, 16, 16, 5, -2);
  const dig = earthCost(patch(filled, n, rect), patch(h, n, rect));
  assert.ok(Math.abs(dig - fill) < 1e-3, "the same stroke in reverse costs the same");
  assert.ok(earthCost(start, h) < 1e-3, "the ground is back, but both strokes were paid for");
});

test("a field's flattening is priced by the cut and the fill together", () => {
  const h = slope(), start = h.slice();
  const rect = flatten(h, n, 16, 16, 6, 9);
  let cut = 0, fill = 0;
  for (let i = 0; i < h.length; i++) { const d = h[i] - start[i]; if (d > 0) fill += d; else cut -= d; }
  assert.ok(cut > 1 && fill > 1);
  assert.ok(Math.abs(earthCost(patch(start, n, rect), patch(h, n, rect)) - (cut + fill)) < 1e-3);
});

test("a stroke clipped at the bottom of the world costs only the ground that moved", () => {
  const h = new Float32Array(n * n).fill(0.5), start = h.slice();
  const rect = brush(h, n, 16, 16, 4, -10);
  let moved = 0;
  for (let i = 0; i < h.length; i++) moved += start[i] - h[i];
  assert.ok(Math.abs(earthCost(patch(start, n, rect), patch(h, n, rect)) - moved) < 1e-4);
  assert.ok(moved <= 0.5 * h.length);
});

test("many tiny strokes cost what one big stroke costs", () => {
  const a = slope(), b = slope(), start = a.slice();
  brush(a, n, 16, 16, 5, 3);
  let small = 0;
  for (let k = 0; k < 300; k++) {
    const before = b.slice();
    const rect = brush(b, n, 16, 16, 5, 0.01);
    small += earthCost(patch(before, n, rect), patch(b, n, rect));
  }
  const big = earthCost(start, a);
  assert.ok(Math.abs(small - big) / big < 1e-3, `${small} vs ${big}`);
});

test("the budget pays to the last unit and refuses one more", () => {
  const budget = { limit: 10, used: 0 };
  const full = trySpend(trySpend(budget, 4)!, 6);
  assert.deepEqual(full, { limit: 10, used: 10 });
  assert.equal(trySpend(full!, 1e-9), null);
  assert.deepEqual(trySpend(full!, 0), full, "an edit that moves nothing is free");
  assert.deepEqual(budget, { limit: 10, used: 0 }, "the input is not changed");
  assert.throws(() => trySpend(budget, -1));
  assert.throws(() => trySpend(budget, Number.NaN));
  assert.throws(() => earthCost(new Float32Array(3), new Float32Array(4)));
});

test("the year refuses an edit it cannot pay for and leaves the ground as it was", () => {
  const year = createYear(42);
  const g = year.game;
  assert.equal(g.earth.limit, EARTH_LIMIT);
  // Fill until the budget runs out, moving along so no spot reaches the bank height cap.
  let last: ReturnType<typeof act> = { rect: null };
  const spot = (k: number) => ({ x: 30 + ((k * 13) % 190), y: 40 + ((k * 7) % 60) });
  for (let k = 0; k < 1000 && "rect" in last; k++) last = act(year, { type: "fill", ...spot(k), radius: 6, amount: 2 });
  assert.ok("problem" in last && /earth/.test(last.problem));
  assert.ok(g.earth.used <= g.earth.limit && g.earth.used > g.earth.limit - 200);
  // Then with tiny strokes, until almost nothing is left.
  last = { rect: null };
  for (let k = 0; k < 100000 && "rect" in last; k++) last = act(year, { type: "fill", ...spot(k), radius: 6, amount: 0.01 });
  assert.ok("problem" in last);
  assert.ok(g.earth.limit - g.earth.used < 0.5);
  const ground = year.sim.terrain.slice(), used = g.earth.used;
  assert.ok("problem" in act(year, { type: "dig", x: 150, y: 150, radius: 8, amount: 5 }));
  assert.deepEqual(year.sim.terrain, ground);
  assert.equal(g.earth.used, used);
  const fields = g.farms.length;
  for (let x = 20; x < 236; x += 11) for (let y = 100; y < 236; y += 13) act(year, { type: "plant", x, y });
  assert.equal(g.farms.length, fields, "no field is planted without the earth to level it");
  assert.deepEqual(year.sim.terrain, ground);
});
